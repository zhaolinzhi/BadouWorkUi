/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';
import type { IMessageToolCall } from '@/common/chat/chatLib';
import { aionrsWriteToFileChangeInfo, extractAionrsWrittenFile } from '@/renderer/utils/file/aionrsWriteFile';

const makeToolCall = (args: Record<string, unknown>, name = 'Write'): IMessageToolCall => ({
  id: 'tc-1',
  msg_id: 'msg-1',
  conversation_id: 'conversation-1',
  type: 'tool_call',
  position: 'left',
  content: { call_id: 'call-1', name, args, status: 'completed' },
  created_at: 100,
});

describe('extractAionrsWrittenFile', () => {
  it('extracts the file the aionrs Write tool wrote', () => {
    const written = extractAionrsWrittenFile(
      makeToolCall({ file_path: '/ws/make_doc.py', content: 'print(1)\nprint(2)' })
    );

    expect(written).toEqual({ filePath: '/ws/make_doc.py', content: 'print(1)\nprint(2)' });
  });

  it('returns null for other tool names', () => {
    expect(extractAionrsWrittenFile(makeToolCall({ file_path: '/ws/a.py' }, 'Read'))).toBeNull();
    expect(extractAionrsWrittenFile(makeToolCall({ command: 'ls' }, 'ExecCommand'))).toBeNull();
  });

  it('returns null when file_path is missing or not a string', () => {
    expect(extractAionrsWrittenFile(makeToolCall({ content: 'x' }))).toBeNull();
    expect(extractAionrsWrittenFile(makeToolCall({ file_path: 123 }))).toBeNull();
    expect(extractAionrsWrittenFile(makeToolCall({ file_path: '' }))).toBeNull();
  });

  it('keeps filePath valid even when content is not a string', () => {
    const written = extractAionrsWrittenFile(makeToolCall({ file_path: '/ws/a.txt', content: 42 }));

    expect(written?.filePath).toBe('/ws/a.txt');
    expect(written?.content).toBeUndefined();
  });

  it('tolerates an undefined message', () => {
    expect(extractAionrsWrittenFile(undefined)).toBeNull();
    expect(extractAionrsWrittenFile(null)).toBeNull();
  });
});

describe('aionrsWriteToFileChangeInfo', () => {
  it('maps an aionrs Write to a pure-addition FileChangeInfo', () => {
    const info = aionrsWriteToFileChangeInfo({ filePath: '/ws/deep/make_doc.py', content: 'a\nb\nc' });

    expect(info.file_name).toBe('make_doc.py');
    expect(info.fullPath).toBe('/ws/deep/make_doc.py');
    expect(info.insertions).toBe(3);
    expect(info.deletions).toBe(0);
    expect(info.diff).toBe('');
  });

  it('counts a single-line content as one insertion', () => {
    const info = aionrsWriteToFileChangeInfo({ filePath: '/ws/a.txt', content: 'only line' });

    expect(info.insertions).toBe(1);
    expect(info.deletions).toBe(0);
  });

  it('falls back to one insertion when content is absent', () => {
    const info = aionrsWriteToFileChangeInfo({ filePath: '/ws/a.txt' });

    expect(info.insertions).toBe(1);
    expect(info.diff).toBe('');
  });

  it('handles windows-style paths in the basename', () => {
    const info = aionrsWriteToFileChangeInfo({ filePath: 'C:\\ws\\report.docx', content: 'x' });

    expect(info.file_name).toBe('report.docx');
  });
});
