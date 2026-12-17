/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone(直接 `vite dev` 打开 7991)时的内存假 bridge
 *
 * 背景
 * ====
 * meeting-recording 的数据通道是宿主注入的 `window.ipcBridge.meetingRecording`。
 * 独立运行时没有宿主(也没有 Electron 主进程),bridge 根本不存在 ——
 * `__qiankun__/ipc.ts` 的 resolver 会直接抛错。而 `RecordingListPage` 在
 * **挂载时**就 `await ipcBridge.meetingRecording.list.invoke()` 取列表,取不到就
 * 抛错,整页被 React error boundary 接管,报 "Unexpected Application Error!"。
 *
 * 做法
 * ====
 * 独立运行时由 `main.ts` 把这份假 bridge 装到 `window.ipcBridge` 上 ——
 * 相当于「自己当自己的宿主」。装完之后 resolver 的间接 eval 分支照样命中,
 * 页面正常渲染,录音 / 转写都作用在内存数据上。
 *
 * 边界
 * ====
 * - 只在 dev 装(见 `main.ts` 里的 `import.meta.env.DEV` 判断):生产产物由宿主
 *   提供真 bridge,万一脱离宿主直接打开,宁可报错也不要拿假数据糊弄人。
 * - 宿主已经注入过 bridge 时不覆盖(见 `installStandaloneMockBridge`)。
 * - 数据只在内存里:刷新页面即回到种子数据。
 */
import type { MeetingRecording, RecordingChunk } from '@common/types/meetingRecording';
import type { MeetingRecordingBridge } from './ipc';

/** 种子数据:一条已经转写完的录音,够把列表 / 详情都点一遍。 */
function createSeedRecordings(): MeetingRecording[] {
  const createdAt = Date.parse('2026-01-01T00:00:00.000Z');
  const chunk: RecordingChunk = {
    index: 0,
    durationMs: 125,
    transcription: 'Standalone dev mock transcription — 静音音频,听不出声音。',
    status: 'transcribed',
  };
  return [
    {
      id: 'mr_mock_1',
      name: 'Standalone dev 录音',
      createdAt,
      updatedAt: createdAt,
      mimeType: 'audio/wav',
      durationMs: 125,
      polishedText: '',
      polishStatus: 'pending',
      chunks: [chunk],
    },
  ];
}

/** 内存里的假 bridge。方法签名与 `__qiankun__/ipc.ts` 声明的 `MeetingRecordingBridge` 对齐。 */
export function createStandaloneMockBridge(): { meetingRecording: MeetingRecordingBridge } {
  const recordings = createSeedRecordings();

  return {
    meetingRecording: {
      list: {
        // 深一层拷贝分片:真 bridge 的数据是跨进程结构化克隆过去的,调用方改不到
        // 宿主那一份。内存假 bridge 也照这个语义来,免得"改列表"意外改坏种子数据。
        invoke: async () => recordings.map((r) => ({ ...r, chunks: r.chunks.map((c) => ({ ...c })) })),
      },
      get: {
        invoke: async ({ id }) => {
          const found = recordings.find((r) => r.id === id);
          if (!found) throw new Error(`[meeting-recording standalone mock] recording "${id}" not found`);
          return { ...found, chunks: found.chunks.map((c) => ({ ...c })) };
        },
      },
      create: {
        invoke: async ({ name, mime_type, duration_ms }) => {
          const now = Date.now();
          const id = `mr_${crypto.randomUUID()}`;
          recordings.unshift({
            id,
            name,
            createdAt: now,
            updatedAt: now,
            mimeType: mime_type,
            durationMs: duration_ms,
            polishedText: '',
            polishStatus: 'pending',
            chunks: [],
          });
          return { id };
        },
      },
      delete: {
        invoke: async ({ id }) => {
          const index = recordings.findIndex((r) => r.id === id);
          if (index >= 0) recordings.splice(index, 1);
        },
      },
      transcribe: {
        invoke: async ({ id }) => {
          const recording = recordings.find((r) => r.id === id);
          if (!recording) throw new Error(`[meeting-recording standalone mock] recording "${id}" not found`);
          // 假 bridge 没有异步转写事件 —— 同步置为已转写即可(前端轮询也能拿到结果)。
          recording.chunks = recording.chunks.map((chunk) => ({
            ...chunk,
            status: 'transcribed' as const,
            transcription: 'Standalone dev mock transcription.',
          }));
          return { id };
        },
      },
      cancelTranscribe: {
        invoke: async () => {},
      },
    },
  };
}

/**
 * 把内存假 bridge 装到 `window.ipcBridge` 上。
 *
 * 宿主(shell)已经注入过 bridge 时**不覆盖** —— 真数据优先。
 *
 * @returns 是否真的装上了(没装 = 宿主已经有真 bridge,或不在浏览器环境)。
 */
export function installStandaloneMockBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const carrier = window as unknown as { ipcBridge?: Record<string, unknown> };
  const existing = carrier.ipcBridge;
  if (existing && existing.meetingRecording) return false;

  const bridge = createStandaloneMockBridge();
  // `...existing`:existing 是 undefined 时展开也不会报错(等价于展开空对象)
  carrier.ipcBridge = { ...existing, ...bridge };
  // eslint-disable-next-line no-console
  console.info('[meeting-recording] standalone dev: using in-memory mock bridge');
  return true;
}
