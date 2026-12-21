/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Maps the backend snake_case response shape for meeting recordings to the
 * camelCase shape consumed by the renderer.
 *
 * Mirrors `notebookMapper.ts` — the mapper is self-contained so the
 * meeting-recording micro-app can import the renderer-facing types via the
 * `@common/adapter/recordingMapper` alias.
 */

export interface ApiRecordingChunk {
  index: number;
  duration_ms: number;
  status: 'pending' | 'transcribed' | 'failed';
  transcription?: string | null;
  error?: string | null;
}

export interface ApiMeetingRecording {
  id: string;
  name: string;
  mime_type: string;
  duration_ms: number;
  chunks: ApiRecordingChunk[];
  created_at: number;
  updated_at: number;
  /** 成品文本：分片合并原文（未整理/整理失败时）或整理稿（`done` 时）。 */
  polished_text?: string | null;
  /** `pending` | `transcribed` | `running` | `done` | `failed`。 */
  polish_status?: string;
  /** 失败原因；仅 `failed` 时有值。 */
  polish_error?: string | null;
}

export interface ApiCreateRecordingResponse {
  id: string;
}

/** 切片状态：待转写 / 已转写 / 转写失败。 */
export type RecordingChunkStatus = 'pending' | 'transcribed' | 'failed';

export interface RecordingChunk {
  index: number;
  durationMs: number;
  status: RecordingChunkStatus;
  transcription: string;
  error?: string;
}

/**
 * 成品文本的产出状态。
 *
 * - `pending`：转写未完成，还没有文本产出
 * - `transcribed`：分片合并原文已就绪，尚未整理
 * - `running`：LLM 整理进行中
 * - `done`：整理完成，`polishedText` 是整理稿
 * - `failed`：有分片转写失败或整理失败，`polishedText` 保留合并原文
 */
export type RecordingPolishStatus = 'pending' | 'transcribed' | 'running' | 'done' | 'failed';

export interface MeetingRecording {
  id: string;
  name: string;
  mimeType: string;
  durationMs: number;
  chunks: RecordingChunk[];
  createdAt: number;
  updatedAt: number;
  /** 成品文本：分片合并原文（未整理/整理失败时）或整理稿（`done` 时）。 */
  polishedText?: string;
  /** 成品文本的产出状态；缺省视为 `pending`。 */
  polishStatus?: RecordingPolishStatus;
  /** 失败原因；仅 `failed` 时有值。 */
  polishError?: string;
}

export function fromApiRecordingChunk(api: ApiRecordingChunk): RecordingChunk {
  return {
    index: api.index,
    durationMs: api.duration_ms,
    status: api.status,
    transcription: api.transcription ?? '',
    error: api.error ?? undefined,
  };
}

export function fromApiRecording(api: ApiMeetingRecording): MeetingRecording {
  return {
    id: api.id,
    name: api.name,
    mimeType: api.mime_type,
    durationMs: api.duration_ms,
    chunks: (api.chunks ?? []).map(fromApiRecordingChunk),
    createdAt: api.created_at,
    updatedAt: api.updated_at,
    polishedText: api.polished_text ?? '',
    polishStatus: (api.polish_status ?? 'pending') as RecordingPolishStatus,
    polishError: api.polish_error ?? undefined,
  };
}

export function fromApiRecordingList(api: ApiMeetingRecording[]): MeetingRecording[] {
  return api.map(fromApiRecording);
}
