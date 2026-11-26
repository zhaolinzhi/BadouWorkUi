/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记页「AI 帮写」入口的回归锁。
 *
 * 锁四件事：
 *   1. 没选中笔记时不显示「AI 帮写」按钮（没有正文可帮写）；
 *   2. 选中笔记后按钮出现在编辑区右上角；
 *   3. 点它展开右侧面板，按钮同时消失（设计稿规则）；
 *   4. 面板的「收起」把面板关掉、按钮放回来。
 *
 * i18n mock 返回 **key** 而不是 defaultValue —— 断言锁的是「用了哪个词条」。
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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
});
