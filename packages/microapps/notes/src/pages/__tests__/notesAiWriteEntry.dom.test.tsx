/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记页「AI 帮写」入口的回归锁。
 *
 * 锁五件事：
 *   1. 没选中笔记时不显示「AI 帮写」按钮（没有正文可帮写）；
 *   2. 选中笔记后按钮出现在编辑区右上角；
 *   3. 点它展开右侧面板，按钮同时消失（设计稿规则）；
 *   4. 面板的「收起」把面板关掉、按钮放回来；
 *   5. 展开的面板拿到当前笔记 id（每条笔记一条会话）。
 *
 * i18n mock 返回 **key** 而不是 defaultValue —— 断言锁的是「用了哪个词条」。
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MicroAppProps } from '@renderer/micro-app/types';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty' as const, init: () => {} },
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (k: string) => k,
  }),
}));

// vditor 在 jsdom 里没有 lute，换成只够用的假实现。
vi.mock('vditor', () => ({
  default: class VditorMock {
    vditor: { id: string } | null = { id: 'mock' };
    constructor(_id: string, _options: unknown) {}
    getValue() {
      return '';
    }
    setValue(_v: string) {}
    setTheme() {}
    insertValue() {}
    destroy() {}
    focus() {}
    blur() {}
  },
}));
vi.mock('vditor/dist/index.css', () => ({}));

// 列表与知识库数据走假实现，不碰 IPC。
vi.mock('../../hooks/useNotebookList', () => ({
  useNotebookList: () => ({
    notebooks: [],
    notes: [
      {
        id: 'note-2',
        title: '城市绿化',
        notebookId: 'nb-1',
        filePath: '/tmp/note-2.md',
        summary: '城市绿化的可行性方案。',
        tags: [],
        star: false,
        createdAt: '2026-11-25T00:00:00.000Z',
        updatedAt: '2026-11-25T00:00:00.000Z',
      },
      {
        id: 'note-1',
        title: '知识库与笔记协同设计',
        notebookId: 'nb-1',
        filePath: '/tmp/note-1.md',
        summary: '让资料沉淀与内容创作形成闭环。',
        tags: [],
        star: false,
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
    loading: false,
    error: null,
    getNotesByNotebookId: () => [],
    getNoteById: () => undefined,
    getNotebookById: () => undefined,
    loadNoteContent: async () => '',
    createNotebook: async () => ({ id: 'nb-1', name: '笔记', createdAt: '', updatedAt: '' }),
    renameNotebook: async () => {},
    deleteNotebook: async () => {},
    createNote: async () => ({}),
    renameNote: async () => {},
    updateNoteContent: () => {},
    deleteNote: async () => {},
    toggleNoteStar: async () => {},
    setNoteStar: async () => {},
    moveNoteToNotebook: async () => {},
  }),
}));

vi.mock('../../hooks/useKnowledgeBaseOptions', () => ({
  useKnowledgeBaseOptions: () => ({
    personalItems: [],
    sharedItems: [],
    loading: false,
    error: null,
    hasMore: false,
    loadMore: () => {},
    ensureLoaded: () => {},
  }),
}));

// 面板现在是会话形态 —— 渲染真实的 AiWritePanel 会把聊天状态、助手列表、
// 模型列表一起拉进来，这里给三个 hook 打桩，让测试只关心入口接线。
vi.mock('../../hooks/useNotesAiConversation', () => ({
  useNotesAiConversation: () => ({
    status: 'idle',
    messages: [],
    turnSelections: [],
    restoring: false,
    send: vi.fn(),
    abort: vi.fn(),
    regenerate: vi.fn(),
    reset: vi.fn(),
  }),
}));

vi.mock('../../hooks/useNotesAiAssistant', () => ({
  useNotesAiAssistant: () => ({
    assistantId: 'aionrs-0',
    defaultModelName: 'model-a',
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock('../../hooks/useNotesAiModelOptions', () => ({
  useNotesAiModelOptions: () => ({
    groups: [],
    options: [],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

import { AppContext } from '../../AppContext';
import NotesPage from '../NotesPage';

const ctx = {
  token: 'test-token',
  userInfo: { id: 'u-1', username: 'tester' },
  systemCode: 'notes',
  baseApi: 'https://example.test',
  shellVersion: '0.0.0',
  theme: 'light',
  locale: 'zh-CN',
  isMobile: false,
  on: () => () => {},
  emit: () => {},
  navigate: () => {},
  navigateExternal: () => {},
} as unknown as MicroAppProps;

const renderPage = () =>
  render(
    <AppContext.Provider value={ctx}>
      <NotesPage />
    </AppContext.Provider>
  );

/** 选中列表里的第一篇笔记 —— 没有选中笔记时编辑区是空态，不显示「AI 帮写」。 */
const selectFirstNote = () => {
  fireEvent.click(screen.getByText('知识库与笔记协同设计'));
};

describe('笔记页的 AI 帮写入口', () => {
  it('没选中笔记时不显示入口', () => {
    renderPage();
    expect(screen.queryByRole('button', { name: 'settings.notesAiWrite' })).toBeNull();
  });

  it('选中笔记后,编辑区右上角有「AI 帮写」按钮', () => {
    renderPage();
    selectFirstNote();
    expect(screen.getByRole('button', { name: 'settings.notesAiWrite' })).toBeTruthy();
  });

  it('点按钮展开面板，按钮同时隐藏', () => {
    renderPage();
    selectFirstNote();

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWrite' }));

    expect(screen.getByTestId('notes-ai-write-panel')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'settings.notesAiWrite' })).toBeNull();
  });

  it('「收起」把面板关掉，按钮回来', () => {
    renderPage();
    selectFirstNote();

    fireEvent.click(screen.getByRole('button', { name: 'settings.notesAiWrite' }));
    fireEvent.click(screen.getByTestId('notes-ai-write-collapse'));

    expect(screen.queryByTestId('notes-ai-write-panel')).toBeNull();
    expect(screen.getByRole('button', { name: 'settings.notesAiWrite' })).toBeTruthy();
  });

  it('展开面板后，把当前笔记 id 传给面板（每条笔记一条会话）', async () => {
    renderPage();
    selectFirstNote();

    fireEvent.click(screen.getByTestId('notes-ai-write-toggle'));

    await waitFor(() => {
      expect(screen.getByTestId('notes-ai-write-panel')).toBeTruthy();
    });
    expect(screen.getByTestId('notes-ai-write-panel').getAttribute('data-note-id')).toBe('note-1');
  });

  it('切到另一篇笔记时，AI 帮写面板自动收起', async () => {
    renderPage();
    selectFirstNote();

    fireEvent.click(screen.getByTestId('notes-ai-write-toggle'));
    await waitFor(() => {
      expect(screen.getByTestId('notes-ai-write-panel')).toBeTruthy();
    });

    // 切到另一篇笔记 —— 面板收起（每条笔记一条会话，开着切会换掉正在进行的对话）。
    fireEvent.click(screen.getByText('城市绿化'));

    await waitFor(() => {
      expect(screen.queryByTestId('notes-ai-write-panel')).toBeNull();
    });
    // 入口按钮回来，用户可以随时再点开。
    expect(screen.getByRole('button', { name: 'settings.notesAiWrite' })).toBeTruthy();
  });

  it('编辑器里打字清空选区后，面板的引用 chip 仍保留（快照不被冲掉）', async () => {
    renderPage();
    selectFirstNote();

    fireEvent.click(screen.getByTestId('notes-ai-write-toggle'));
    await waitFor(() => {
      expect(screen.getByTestId('notes-ai-write-panel')).toBeTruthy();
    });

    /*
     * 在编辑器内构造非空选区（模拟用户划词）—— 面板出现引用 chip。
     * VditorEditor 只渲染一个根 div（id 以 `vditor-` 开头），选区必须落在
     * 它里面才算数。
     */
    const editorEl = document.querySelector('[id^="vditor-"]') as HTMLElement | null;
    if (!editorEl) throw new Error('VditorEditor 容器没渲染出来');
    const paragraph = document.createElement('p');
    paragraph.textContent = '被选中的原文';
    editorEl.appendChild(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));

    await waitFor(() => {
      expect(screen.getByTestId('notes-ai-write-quote')).toBeTruthy();
    });
    expect(screen.getByTestId('notes-ai-write-quote').textContent).toContain('被选中的原文');

    /*
     * 用户点进面板输入框打字 —— 编辑器内选区折叠成空（toString() 为空串）。
     * 快照方案下这次「空上报」不得冲掉面板已经拿到的引用：
     * chip 要还在，且文本仍是划的那句。
     * 派发包在 act() 里 —— 不冲刷的话读到的还是旧 DOM，测不出 bug。
     */
    const collapsed = range.cloneRange();
    collapsed.collapse(false);
    act(() => {
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(collapsed);
      document.dispatchEvent(new Event('selectionchange'));
    });

    expect(screen.getByTestId('notes-ai-write-quote')).toBeTruthy();
    expect(screen.getByTestId('notes-ai-write-quote').textContent).toContain('被选中的原文');
  });
});
