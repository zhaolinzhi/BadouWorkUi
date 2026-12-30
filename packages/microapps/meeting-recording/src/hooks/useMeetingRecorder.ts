/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchSttConfig } from '../api/localAsr';
import { createRecording, transcribeRecording, uploadChunk } from '../api/recordings';
import { useRecordingName } from './useRecordingName';
import { createWavChunkRecorder, type WavChunkRecorderHandle } from './wavChunkRecorder';

export type MeetingRecorderStatus = 'idle' | 'requesting' | 'recording' | 'finalizing' | 'error';

export type MeetingRecorderErrorCode =
  | 'permission-denied'
  | 'no-device'
  | 'recording-unsupported'
  | 'save-failed'
  | 'unknown';

const RECORDING_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'] as const;

const pickRecordingMimeType = (): string => {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  return RECORDING_MIME_TYPES.find((m) => MediaRecorder.isTypeSupported(m)) || '';
};

const mapStartError = (error: unknown): MeetingRecorderErrorCode => {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'permission-denied';
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'no-device';
  }
  return 'unknown';
};

/**
 * 录音的名字由**调用方**给出 —— 录音设置弹窗里用户填的名字;没给就用
 * `useRecordingName` 的自动命名(「录音 · 10月26日 10:24」)。
 */
export const useMeetingRecorder = () => {
  const { buildDefaultName } = useRecordingName();
  const [status, setStatus] = useState<MeetingRecorderStatus>('idle');
  const [errorCode, setErrorCode] = useState<MeetingRecorderErrorCode | undefined>(undefined);
  const [durationMs, setDurationMs] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // We keep every per-50-s `dataavailable` slice as a separate chunk and
  // upload them one by one to the backend, which stores them as files and
  // transcribes them serially.
  //
  // We store the *promise* from `event.data.arrayBuffer()` rather than
  // `.then(push)`-ing the resolved value. The reason is a race that
  // surfaced with short recordings (<50s, single slice) where
  // MediaRecorder fires `dataavailable` *during* `stop()` — if we
  // asynchronously push resolved buffers via `.then()`, the `stop` event
  // can fire before the `arrayBuffer()` Promise resolves, leaving
  // `chunksRef.current` empty when `stop()` reads the array. The result
  // would be a 0-byte upload. Awaiting every pending promise in `stop()`
  // closes that window.
  const chunksRef = useRef<Promise<ArrayBuffer>[]>([]);
  const startedAtRef = useRef(0);
  const mimeTypeRef = useRef<string>('');
  // 本地引擎需要 WAV 分片（webm 里的 Opus 无法在浏览器/后端解码回 PCM）。
  // 只有选了本地引擎时才起这条采集链 —— 远程引擎不需要，白传一遍是浪费带宽。
  const wavRecorderRef = useRef<WavChunkRecorderHandle | null>(null);
  // 本次录音是否走本地引擎（决定要不要采 PCM）。
  const localEngineRef = useRef(false);
  // 本次录音的名字:录音设置弹窗里用户填的名字,没填就用自动命名。
  const nameRef = useRef<string>('');

  useEffect(() => {
    return () => {
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      wavRecorderRef.current = null;
    };
  }, []);

  const start = useCallback(
    async (options?: { name?: string }) => {
      if (status === 'recording' || status === 'requesting') return;
      setErrorCode(undefined);
      setDurationMs(0);
      setStatus('requesting');
      nameRef.current = options?.name?.trim() || buildDefaultName();

      const mimeType = pickRecordingMimeType();
      if (!mimeType) {
        setErrorCode('recording-unsupported');
        setStatus('error');
        return;
      }
      mimeTypeRef.current = mimeType;

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        setErrorCode(mapStartError(error));
        setStatus('error');
        return;
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType });
      } catch (error) {
        stream.getTracks().forEach((t) => t.stop());
        setErrorCode(mapStartError(error));
        setStatus('error');
        return;
      }

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      startedAtRef.current = performance.now();

      // 读一次转写配置：本地引擎才需要 PCM 分片。
      let localEngine = false;
      try {
        const config = await fetchSttConfig();
        localEngine = config?.engine === 'local';
      } catch {
        // 读不到配置就按远程处理 —— 不影响录音本身。
        localEngine = false;
      }
      localEngineRef.current = localEngine;
      if (localEngine) {
        wavRecorderRef.current = await createWavChunkRecorder(stream);
      }

      recorder.ondataavailable = (event) => {
        if (event.data.size === 0) return;
        // Store the promise itself, not a `.then(...)` push. The promise
        // resolves asynchronously inside the browser's Blob implementation;
        // if we awaited each one inside this callback the next timeslice
        // (or the synchronous `stop` event) could be delayed. Collecting
        // promises lets us fan out all the reads and join them at stop().
        chunksRef.current.push(event.data.arrayBuffer());
      };

      recorder.start(50_000); // ≤50 s per chunk
      setStatus('recording');
    },
    [status, buildDefaultName]
  );

  const stop = useCallback(async (): Promise<void> => {
    const recorder = recorderRef.current;
    const stream = streamRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    setStatus('finalizing');

    const stoppedAt = performance.now();
    const recordedDurationMs = Math.max(0, Math.round(stoppedAt - startedAtRef.current));

    const stopped = new Promise<void>((resolve) => {
      recorder.addEventListener('stop', () => resolve(), { once: true });
    });
    recorder.stop();
    stream?.getTracks().forEach((t) => t.stop());
    await stopped;

    const effectiveMimeType = recorder.mimeType || mimeTypeRef.current || 'audio/webm';

    // 收 PCM 分片（本地引擎用）。环境不支持 AudioWorklet 时 chunks 为空，
    // 后端会明确报「本地转写需要 WAV 分片」，不会静默改走远程。
    const wavChunks = wavRecorderRef.current ? (await wavRecorderRef.current.stop()).chunks : [];
    wavRecorderRef.current = null;

    try {
      // Wait for every queued `arrayBuffer()` Promise to resolve before
      // reading the array. `await stopped` only guarantees the `stop`
      // event fired, not that the bytes from the trailing `dataavailable`
      // slice have been copied out of the Blob. Without this fan-in, short
      // recordings (<50s, single slice) can race and upload 0 bytes.
      const buffers = await Promise.all(chunksRef.current);

      // 1) 建记录，拿到后端分配的 id。
      const id = await createRecording({
        name: nameRef.current || buildDefaultName(),
        mimeType: effectiveMimeType,
        durationMs: recordedDurationMs,
      });

      // 2) 逐片上传（串行）。本地引擎时同片附上 WAV。
      for (let index = 0; index < buffers.length; index += 1) {
        const blob = new Blob([buffers[index]], { type: effectiveMimeType });
        const pcmBlob = wavChunks[index];
        await uploadChunk(id, index, blob, pcmBlob);
      }

      // 3) 让后端起转写（后台任务，立即返回）。
      await transcribeRecording(id);
    } catch {
      setErrorCode('save-failed');
      setStatus('error');
      return;
    }

    recorderRef.current = null;
    streamRef.current = null;
    wavRecorderRef.current = null;
    localEngineRef.current = false;
    setStatus('idle');
    setDurationMs(0);
  }, [buildDefaultName]);

  useEffect(() => {
    if (status !== 'recording') return;
    let frame = 0;
    const tick = () => {
      setDurationMs(Math.max(0, Math.round(performance.now() - startedAtRef.current)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [status]);

  const reset = useCallback(() => {
    setErrorCode(undefined);
    setDurationMs(0);
    setStatus('idle');
  }, []);

  return { status, durationMs, errorCode, start, stop, reset };
};
