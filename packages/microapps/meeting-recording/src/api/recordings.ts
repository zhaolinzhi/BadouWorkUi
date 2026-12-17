/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 会议录音 HTTP 客户端。
 *
 * 走主进程注入的 `window.ipcBridge.meetingRecording`（主进程侧是 HTTP 后端）。
 * 与 `notes` 微应用同一套通道 —— 微应用自己不 fetch，避免 Electron 模式下
 * `baseApi` 缺失导致请求打到 Vite dev server。
 */
import { ipcBridge } from '../__qiankun__/ipc';
import type { MeetingRecording } from '@common/types/meetingRecording';

export interface CreateRecordingInput {
  name: string;
  mimeType: string;
  durationMs: number;
}

/** 建录音记录，返回后端分配的 id。 */
export const createRecording = async (input: CreateRecordingInput): Promise<string> => {
  const result = await ipcBridge.meetingRecording.create.invoke({
    name: input.name,
    mime_type: input.mimeType,
    duration_ms: input.durationMs,
  });
  return result.id;
};

/**
 * 上传一片音频。
 *
 * 走**宿主**的 `window.ipcBridge.meetingRecording`（主进程侧是 HTTP 后端）。
 * 微应用不能自己 fetch —— 它 bundle 里那份 httpBridge 副本解析不出后端端口
 * （`currentBackendPort` 恒为 0，qiankun 沙箱下 `window.__backendPort` 又读不到），
 * `getBaseUrl()` 会返回 `''`，请求打到 Vite dev server 上 404，后端永远收不到。
 * 症状是「记录建成了、切片一片都没上传」，后端日志里连 PUT 都没有。
 */
export const uploadChunk = async (
  recordingId: string,
  chunkIndex: number,
  blob: Blob,
  pcmBlob?: Blob
): Promise<void> => {
  await ipcBridge.meetingRecording.uploadChunk.invoke({
    recordingId,
    chunkIndex,
    blob,
    pcmBlob,
  });
};

/**
 * 取一片音频,连同它的 Content-Type。
 *
 * Blob 的 `type` 就是响应头里的那个值(bridge 构造 Blob 时显式带上),所以
 * 不必再发一次请求去读头 —— 播放端只需要一个 `<audio>` 能认的 MIME。
 */
export const fetchChunkBytes = async (
  recordingId: string,
  chunkIndex: number
): Promise<{ bytes: Blob; mimeType: string }> => {
  const bytes = await ipcBridge.meetingRecording.chunkBytes.invoke({ id: recordingId, chunkIndex });
  return { bytes, mimeType: bytes.type || 'audio/webm' };
};

/** 列出全部录音。 */
export const listRecordings = async (): Promise<MeetingRecording[]> => ipcBridge.meetingRecording.list.invoke();

/** 取单条录音（含每片转写状态）—— 轮询用。 */
export const getRecording = async (id: string): Promise<MeetingRecording> =>
  ipcBridge.meetingRecording.get.invoke({ id });

/** 起转写（后端后台任务）。重复调用即重试。 */
export const transcribeRecording = async (id: string): Promise<void> => {
  await ipcBridge.meetingRecording.transcribe.invoke({ id });
};

/** 协作式取消转写。 */
export const cancelTranscribe = async (id: string): Promise<void> => {
  await ipcBridge.meetingRecording.cancelTranscribe.invoke({ id });
};

/** 删录音（连带磁盘目录）。 */
export const deleteRecording = async (id: string): Promise<void> => {
  await ipcBridge.meetingRecording.delete.invoke({ id });
};
