/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * shell → 笔记微应用「打开指定笔记」的回归锁：
 * 1. 挂载时从 localStorage 兜底投递里取出要打开的笔记并选中（一次性的）；
 * 2. 已挂载时收到 `notes:open-note` 事件立刻选中；
 * 3. 目标笔记不在列表里时不选中任何笔记，同时清掉待办（不反复重试）。
 */
import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { MicroAppProps } from '@renderer/micro-app/types';

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty' as const, init: () => {} },
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (k: string) => k,
  }),
}));

vi.mock('vditor', () => ({
  default: class VditorMock {
    vditor: { id: string } | null = { id: 'mock' };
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
import { NOTES_OPEN_NOTE_EVENT, NOTES_OPEN_NOTE_KEY } from '../../notesOpenHandoff';
import NotesPage from '../NotesPage';

let openHandler: ((payload: unknown) => void) | null = null;

const ctx = {
  token: 'test-token',
  userInfo: { id: 'u-1', username: 'tester' },
  systemCode: 'notes',
  baseApi: 'https://example.test',
  shellVersion: '0.0.0',
  theme: 'light',
  locale: 'zh-CN',
  isMobile: false,
  on: (event: string, handler: (payload: unknown) => void) => {
    if (event === NOTES_OPEN_NOTE_EVENT) openHandler = handler;
    return () => {
      if (openHandler === handler) openHandler = null;
    };
  },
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

const isRowActive = (title: string): boolean =>
  screen.getByText(title).closest('button')?.getAttribute('aria-current') === 'true';

beforeEach(() => {
  localStorage.clear();
  openHandler = null;
});

describe('笔记页从 shell 打开指定笔记', () => {
  it('挂载时读走 localStorage 投递，选中对应笔记并清掉键', async () => {
    localStorage.setItem(NOTES_OPEN_NOTE_KEY, 'note-2');
    renderPage();

    await waitFor(() => expect(isRowActive('城市绿化')).toBe(true));
    expect(localStorage.getItem(NOTES_OPEN_NOTE_KEY)).toBeNull();
  });

  it('已挂载时收到 notes:open-note 事件也会选中对应笔记', async () => {
    renderPage();
    expect(openHandler).toBeTruthy();

    act(() => {
      openHandler?.({ noteId: 'note-1' });
    });

    await waitFor(() => expect(isRowActive('知识库与笔记协同设计')).toBe(true));
  });

  it('目标笔记不在列表里时不选中任何笔记，也不留下未消费的投递', async () => {
    localStorage.setItem(NOTES_OPEN_NOTE_KEY, 'missing-note');
    renderPage();

    await waitFor(() => expect(localStorage.getItem(NOTES_OPEN_NOTE_KEY)).toBeNull());
    expect(isRowActive('城市绿化')).toBe(false);
    expect(isRowActive('知识库与笔记协同设计')).toBe(false);
  });
});
