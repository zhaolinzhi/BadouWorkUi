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
  /** LLM 整理后的标准书面中文；后端未整理时为 null / 缺省。 */
  polished_text?: string | null;
  /** `pending` | `running` | `done` | `failed`。 */
  polish_status?: string;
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

/** LLM 整理状态。 */
export type RecordingPolishStatus = 'pending' | 'running' | 'done' | 'failed';

export interface MeetingRecording {
  id: string;
  name: string;
  mimeType: string;
  durationMs: number;
  chunks: RecordingChunk[];
  createdAt: number;
  updatedAt: number;
  /**
   * LLM 整理后的标准书面中文；未整理时为空串。
   *
   * 可选：后端在迁移 043 之前不返回这个字段，旧录音也没有整理结果。
   */
  polishedText?: string;
  /** 整理状态；缺省视为 `pending`。 */
  polishStatus?: RecordingPolishStatus;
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
  };
}

export function fromApiRecordingList(api: ApiMeetingRecording[]): MeetingRecording[] {
  return api.map(fromApiRecording);
}
