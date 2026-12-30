/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * WAV 分片采集器 —— 本地转写专用。
 *
 * 后端的本地转写引擎（sherpa-onnx）吃 16kHz 单声道 PCM WAV，而
 * `MediaRecorder` 产出的是 webm/opus —— 浏览器侧没有能把 webm 解回 PCM 的
 * 纯 JS 途径，后端也没有 Opus 解码器。所以本地引擎模式下，录音时在
 * `MediaRecorder` 之外**并行**跑一条 PCM 采集链：
 *
 *   getUserMedia → AudioContext → AudioWorklet(PCM float32)
 *     → 线性重采样到 16kHz → int16 → 按 50s 一片切成 WAV
 *
 * WAV 第 i 片与 `MediaRecorder` 第 i 片覆盖**同一段墙钟时间**
 * （两者都从录音起点开始、按同样的 50s 节奏切片），后端按 index 配对转写。
 */

/** 本地引擎期望的采样率。 */
const TARGET_SAMPLE_RATE = 16_000;
/** 每片的墙钟时长 —— 与 `MediaRecorder.start(50_000)` 一致。 */
const CHUNK_INTERVAL_MS = 50_000;

export type WavChunkRecorderHandle = {
  /** 停止采集，返回已切好的全部 WAV 片（按时间顺序）+ 尾片。 */
  stop: () => Promise<{ chunks: Blob[]; supported: boolean }>;
};

/** 线性重采样（与桌面端 `pcmRecorder.ts` 同一算法）。 */
const resampleLinear = (samples: Float32Array, fromRate: number, toRate: number): Float32Array => {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const outLength = Math.round(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const index = Math.floor(pos);
    const frac = pos - index;
    const a = samples[index] ?? 0;
    const b = samples[index + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
};

const floatTo16BitPcm = (samples: Float32Array): Int16Array => {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
};

const encodeWavPcm16 = (pcmBytes: Uint8Array, sampleRate: number): Blob => {
  const dataLen = pcmBytes.byteLength;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataLen, true);
  return new Blob([header, new Uint8Array(pcmBytes).buffer], { type: 'audio/wav' });
};

/**
 * AudioWorklet 的处理器源码 —— 走 Blob URL 注入（与桌面端同款做法），
 * 把 float32 采样原样 postMessage 给主线程。
 */
const PROCESSOR_SOURCE = `
class PcmTapProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0]) {
      this.port.postMessage(input[0].slice(0));
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTapProcessor);
`;

/**
 * 开始采集。返回的 handle 在 `stop()` 时给出全部 WAV 片。
 *
 * `supported: false` 表示当前环境没有 AudioWorklet（老 WebView / 部分浏览器）——
 * 调用方应提示用户「此环境不支持本地转写」，而不是静默给出空分片。
 */
export const createWavChunkRecorder = async (stream: MediaStream): Promise<WavChunkRecorderHandle> => {
  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') {
    return { stop: async () => ({ chunks: [], supported: false }) };
  }

  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    // 部分浏览器不支持指定采样率 —— 退回默认采样率，靠重采样兜底。
    context = new AudioContext();
  }

  const blobUrl = URL.createObjectURL(new Blob([PROCESSOR_SOURCE], { type: 'application/javascript' }));
  try {
    await context.audioWorklet.addModule(blobUrl);
  } catch {
    await context.close();
    return { stop: async () => ({ chunks: [], supported: false }) };
  }

  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, 'pcm-tap');

  const contextRate = context.sampleRate;
  // 每片的目标样本数（16kHz × 50s）。
  const chunkTargetSamples = (TARGET_SAMPLE_RATE * CHUNK_INTERVAL_MS) / 1000;
  let buffer: number[] = [];
  const chunks: Blob[] = [];

  const flushChunk = () => {
    if (buffer.length === 0) return;
    const pcm = floatTo16BitPcm(new Float32Array(buffer));
    const bytes = new Uint8Array(pcm.buffer);
    chunks.push(encodeWavPcm16(bytes, TARGET_SAMPLE_RATE));
    buffer = [];
  };

  node.port.onmessage = (event: MessageEvent<Float32Array>) => {
    const resampled = resampleLinear(event.data, contextRate, TARGET_SAMPLE_RATE);
    for (let i = 0; i < resampled.length; i += 1) {
      buffer.push(resampled[i]);
      if (buffer.length >= chunkTargetSamples) {
        flushChunk();
      }
    }
  };

  source.connect(node);
  // worklet 不出声 —— 但必须连到目的地才会在某些浏览器上被驱动。
  node.connect(context.destination);

  return {
    stop: async () => {
      try {
        source.disconnect();
        node.disconnect();
      } catch {
        // 已断开时忽略。
      }
      await context.close().catch(() => undefined);
      URL.revokeObjectURL(blobUrl);
      flushChunk();
      return { chunks, supported: true };
    },
  };
};
