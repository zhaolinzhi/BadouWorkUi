/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export type PreviewContentType =
  | 'markdown'
  | 'diff'
  | 'code'
  | 'html'
  | 'pdf'
  | 'ppt'
  | 'word'
  | 'excel'
  | 'image'
  // Plain text with a table shape. Split out of `excel` because officecli — the
  // renderer `excel` routes to — does not accept .csv at all, so every CSV opened
  // failed there while being perfectly readable as text.
  | 'csv'
  // Formats we can identify but genuinely cannot render: legacy Office binaries,
  // ODF, macro-enabled Office, and HEIC. Previously these were routed to a
  // renderer that could not open them, so they failed with a message telling the
  // user to install officecli — which would not have helped for any of them.
  | 'unsupported'
  | 'url'
  | 'browser';

export interface RemoteImageFetchRequest {
  url: string;
}

/**
 * 预览快照（历史版本）的目标对象：一个被预览的文件 / 页面。
 *
 * 字段名是 camelCase —— 适配层在发请求前会把 `contentType` 换成后端认的
 * `content_type`（见 `common/adapter/ipcBridge.ts` 的 `mapPreviewTarget`）。
 */
export interface PreviewHistoryTarget {
  contentType: PreviewContentType;
  file_path?: string;
  workspace?: string;
  file_name?: string;
  title?: string;
  language?: string;
  conversation_id?: string;
}

/**
 * 一条预览快照的元信息。
 *
 * `created_at` / `size` 沿用后端的时间戳与字节数，不做单位换算。
 */
export interface PreviewSnapshotInfo {
  id: string;
  label: string;
  created_at: number;
  size: number;
  contentType: PreviewContentType;
  file_name?: string;
  file_path?: string;
}
