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
 * 走 `XMLHttpRequest` + `FormData` —— 桥接的 HTTP 客户端只支持 JSON body，
 * 发不了 multipart。参考 `renderer/services/SpeechToTextService.ts` 的做法。
 */
export const uploadChunk = async (recordingId: string, chunkIndex: number, blob: Blob): Promise<void> => {
  const { getBaseUrl } = await import('@/common/adapter/httpBridge');
  const form = new FormData();
  form.append('file', blob, `${String(chunkIndex).padStart(3, '0')}.webm`);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'PUT',
      `${getBaseUrl()}/api/meeting-recordings/${encodeURIComponent(recordingId)}/chunks/${chunkIndex}`
    );
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      reject(new Error(`UPLOAD_FAILED:${xhr.status}`));
    });
    xhr.addEventListener('error', () => reject(new Error('UPLOAD_NETWORK_ERROR')));
    xhr.addEventListener('abort', () => reject(new Error('UPLOAD_ABORTED')));
    xhr.send(form);
  });
};

/** 取一片音频的字节（用于 `<audio>` 播放）。 */
export const fetchChunkBytes = async (
  recordingId: string,
  chunkIndex: number
): Promise<{ bytes: Blob; mimeType: string }> => {
  const { getBaseUrl } = await import('@/common/adapter/httpBridge');
  const response = await fetch(
    `${getBaseUrl()}/api/meeting-recordings/${encodeURIComponent(recordingId)}/chunks/${chunkIndex}`
  );
  if (!response.ok) {
    throw new Error(`READ_CHUNK_FAILED:${response.status}`);
  }
  const mimeType = response.headers.get('Content-Type') || 'audio/webm';
  return { bytes: await response.blob(), mimeType };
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
