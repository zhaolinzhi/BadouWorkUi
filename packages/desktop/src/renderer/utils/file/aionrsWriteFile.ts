/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IMessageToolCall } from '@/common/chat/chatLib';
import type { FileChangeInfo } from './diffUtils';

/**
 * Helpers for the Aionrs engine's file-writing tool.
 *
 * Aionrs (unlike the gemini/acp backends) names its write tool `Write` and
 * ships the payload on the message itself — `args.file_path` + `args.content`,
 * no `result_display`, no diff. The WriteFile card pipeline in MessageList /
 * MessageFileChanges only recognises `name === 'WriteFile'` with a
 * `result_display.file_diff`, so a plain aionrs `Write` would otherwise be
 * folded into the generic "View Steps" list with no clickable card. These
 * helpers bridge the two shapes.
 */

/** A file the aionrs `Write` tool created, extracted from a tool_call message. */
export interface AionrsWrittenFile {
  /** Absolute path of the created file (`args.file_path`). */
  filePath: string;
  /** Full written content (`args.content`), when it is a string. */
  content?: string;
}

/**
 * Extract the file an aionrs `Write` tool_call wrote, or `null` when the
 * message is a different tool (or lacks a usable file_path). Pure — used by
 * MessageList's `processedList` assembly to route Write messages into the
 * file-card pipeline instead of the generic View Steps list.
 */
export const extractAionrsWrittenFile = (message: IMessageToolCall | undefined | null): AionrsWrittenFile | null => {
  const content = message?.content;
  if (!content || content.name !== 'Write') return null;
  const filePath = content.args?.file_path;
  if (typeof filePath !== 'string' || !filePath) return null;
  const writtenContent = content.args?.content;
  return {
    filePath,
    content: typeof writtenContent === 'string' ? writtenContent : undefined,
  };
};

/**
 * Basename of a path, tolerant of `/` and `\` separators (renderer code, so no
 * `node:path`). Mirrors the logic in `explorer/projectRoots.ts`.
 */
const basename = (filePath: string): string => {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(idx + 1) : filePath;
};

/**
 * Aionrs `Write` → `FileChangeInfo` for the file-card pipeline.
 *
 * There is no diff to show: the tool writes a brand-new file, so the card
 * renders as a pure addition (`insertions` = line count, `deletions` = 0) and
 * `diff` stays empty — `MessageFileChanges` treats an empty diff as "open the
 * file itself", not "open a diff view".
 */
export const aionrsWriteToFileChangeInfo = (written: AionrsWrittenFile): FileChangeInfo => ({
  file_name: basename(written.filePath),
  fullPath: written.filePath,
  insertions: written.content ? written.content.split('\n').length : 1,
  deletions: 0,
  diff: '',
});
