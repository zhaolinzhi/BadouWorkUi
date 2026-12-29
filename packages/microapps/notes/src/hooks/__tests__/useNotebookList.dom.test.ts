/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * `useNotebookList.refreshNote` —— 外部（笔记 MCP）改过笔记后，把这一篇
 * 的元数据与正文一起换成本地那份。
 *
 * 为什么单独立一个用例：
 *
 * - `loadNoteContent` 只换正文 —— MCP 也能改标题、标签，只换正文会让侧边栏
 *   显示旧标题；
 * - 两个请求（`get` 取元数据、`raw` 取正文）必须**都**落到 state 里 —— 少一个
 *   就是半更新，界面会显示一半新一半旧。
 */

import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listNotes, getNote, getNoteRaw, listNotebooks } = vi.hoisted(() => ({
  listNotes: vi.fn(),
  getNote: vi.fn(),
  getNoteRaw: vi.fn(),
  listNotebooks: vi.fn(),
}));

vi.mock('../../__qiankun__/ipc', () => ({
  ipcBridge: {
    notebooks: {
      list: { invoke: (...args: unknown[]) => listNotebooks(...args) },
    },
    notes: {
      list: { invoke: (...args: unknown[]) => listNotes(...args) },
      get: { invoke: (...args: unknown[]) => getNote(...args) },
      raw: { invoke: (...args: unknown[]) => getNoteRaw(...args) },
    },
  },
}));

vi.mock('../../AppContext', () => ({
  useAppContext: () => ({ baseApi: '', token: '' }),
}));

import { useNotebookList } from '../useNotebookList';

const NOTE = {
  id: 'note-1',
  title: '旧标题',
  notebookId: null,
  filePath: 'notes/a.md',
  summary: '旧摘要',
  tags: ['旧标签'],
  star: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('useNotebookList.refreshNote', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listNotes.mockResolvedValue([NOTE]);
    listNotebooks.mockResolvedValue([{ id: 'nb-1', name: '我的笔记', createdAt: '', updatedAt: '' }]);
  });

  it('把元数据与正文一起换成本地那份', async () => {
    getNote.mockResolvedValue({ ...NOTE, title: '新标题', tags: ['新标签'], summary: '新摘要' });
    getNoteRaw.mockResolvedValue('# 新正文');

    const { result } = renderHook(() => useNotebookList());
    await waitFor(() => expect(result.current.notes).toHaveLength(1));

    await result.current.refreshNote('note-1');

    await waitFor(() => {
      const note = result.current.notes[0];
      expect(note.title).toBe('新标题');
      expect(note.tags).toEqual(['新标签']);
      expect(note.summary).toBe('新摘要');
      expect(note.content).toBe('# 新正文');
    });
  });

  it('只换目标那篇 —— 别的笔记不动', async () => {
    listNotes.mockResolvedValue([NOTE, { ...NOTE, id: 'note-2', title: '另一篇' }]);
    getNote.mockResolvedValue({ ...NOTE, title: '改过的' });
    getNoteRaw.mockResolvedValue('正文');

    const { result } = renderHook(() => useNotebookList());
    await waitFor(() => expect(result.current.notes).toHaveLength(2));

    await result.current.refreshNote('note-1');

    await waitFor(() => {
      expect(result.current.notes.find((n) => n.id === 'note-1')?.title).toBe('改过的');
      expect(result.current.notes.find((n) => n.id === 'note-2')?.title).toBe('另一篇');
    });
  });

  it('拉不到就抛出去 —— 页面据此报错，不静默吞掉', async () => {
    getNote.mockRejectedValue(new Error('backend down'));
    getNoteRaw.mockResolvedValue('正文');

    const { result } = renderHook(() => useNotebookList());
    await waitFor(() => expect(result.current.notes).toHaveLength(1));

    await expect(result.current.refreshNote('note-1')).rejects.toThrow('backend down');
  });
});
