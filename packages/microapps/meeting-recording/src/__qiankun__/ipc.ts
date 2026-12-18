/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * micro-app → 主进程 IPC bridge 访问层
 *
 * 走 `(0, eval)('window')` 绕过 qiankun 沙箱 Proxy，拿到 host 注入的
 * `window.ipcBridge.meetingRecording`。与 `notes` 微应用同一套机制
 * （参见 `packages/microapps/notes/src/__qiankun__/ipc.ts`）。
 *
 * 数据通道
 * ========
 * 主进程侧的 `ipcBridge.meetingRecording` 现在是 HTTP 后端 —— 录音的音频
 * 字节与转写正文都存在 BadouWorkCore 的 SQLite + 磁盘目录里。微应用不
 * 自己 fetch，避免 Electron 模式下 `baseApi` 缺失导致请求打到 Vite dev server。
 */
import { createIpcResolver } from '@aionui/microapp-shared';
import type { LocalAsrCatalog, LocalAsrDownloadProgress, MeetingRecordingSttConfig } from '@common/types/localAsr';
import type { MeetingRecording, RecordingChunk } from '@common/types/meetingRecording';

type InvokeFn<TParams, TResult> = (params: TParams) => Promise<TResult>;

/** 与主进程 `ipcBridge.meetingRecording` 的形状一一对应。 */
export interface MeetingRecordingBridge {
  list: { invoke: InvokeFn<void, MeetingRecording[]> };
  get: { invoke: InvokeFn<{ id: string }, MeetingRecording> };
  create: { invoke: InvokeFn<{ name: string; mime_type: string; duration_ms: number }, { id: string }> };
  /**
   * 上传一片音频。
   *
   * 音频字节必须由**宿主**发出去 —— 微应用 bundle 里自带的 httpBridge 副本
   * 解析不出后端端口,自己 fetch 会打到 Vite dev server 上,后端收不到。
   */
  uploadChunk: {
    invoke: InvokeFn<{ recordingId: string; chunkIndex: number; blob: Blob; pcmBlob?: Blob }, RecordingChunk>;
  };
  /** 取一片音频的字节,用于 `<audio>` 播放。 */
  chunkBytes: { invoke: InvokeFn<{ id: string; chunkIndex: number }, Blob> };
  delete: { invoke: InvokeFn<{ id: string }, void> };
  transcribe: { invoke: InvokeFn<{ id: string }, { id: string }> };
  cancelTranscribe: { invoke: InvokeFn<{ id: string }, void> };
}

/** 与主进程 `ipcBridge.localAsr` 的形状一一对应。 */
export interface LocalAsrBridge {
  catalog: { invoke: InvokeFn<void, LocalAsrCatalog> };
  installModel: { invoke: InvokeFn<{ modelId: string }, { task_id: string }> };
  installRuntime: { invoke: InvokeFn<{ runtimeId: string }, { task_id: string }> };
  taskProgress: { invoke: InvokeFn<{ taskId: string }, LocalAsrDownloadProgress> };
  getConfig: { invoke: InvokeFn<void, MeetingRecordingSttConfig | undefined> };
  setConfig: { invoke: InvokeFn<MeetingRecordingSttConfig, void> };
  /** 读「是否已经弹过一次录音设置」。 */
  getSettingsConfirmed: { invoke: InvokeFn<void, boolean | undefined> };
  /** 写「是否已经弹过一次录音设置」。 */
  setSettingsConfirmed: { invoke: InvokeFn<boolean, void> };
}

const looksLikeLocalAsrBridge = (b: unknown): b is LocalAsrBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as { catalog?: { invoke?: unknown } };
  return typeof candidate.catalog?.invoke === 'function';
};

const resolveLocalAsr = createIpcResolver<LocalAsrBridge>(
  'localAsr',
  looksLikeLocalAsrBridge,
  '[meeting-recording microapp] ipcBridge.localAsr is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

const looksLikeMeetingRecordingBridge = (b: unknown): b is MeetingRecordingBridge => {
  if (typeof b !== 'object' || b === null) return false;
  const candidate = b as { list?: { invoke?: unknown } };
  return typeof candidate.list?.invoke === 'function';
};

const resolveMeetingRecording = createIpcResolver<MeetingRecordingBridge>(
  'meetingRecording',
  looksLikeMeetingRecordingBridge,
  '[meeting-recording microapp] ipcBridge.meetingRecording is unavailable. ' +
    'This microapp must run inside the AionUi Electron shell (or be mocked in tests).'
);

/** 方便按 `ipcBridge.meetingRecording.list.invoke()` 的形状取用。 */
export const ipcBridge = {
  get meetingRecording(): MeetingRecordingBridge {
    return resolveMeetingRecording();
  },
  get localAsr(): LocalAsrBridge {
    return resolveLocalAsr();
  },
};

export type { MeetingRecording, RecordingChunk };
