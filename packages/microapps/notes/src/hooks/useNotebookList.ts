/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppContext } from '../AppContext';
import { createNotebookApi } from '../api/notebooks';
import { createNotesApi } from '../api/notes';
import type { NoteItem, Notebook } from '../api/types';

/**
 * Manages the local notebooks/notes collection backed by the aionui-notebook
 * REST API exposed by the qiankun shell (`baseApi` + `token` from
 * `useAppContext()`).
 *
 * - `notebooks` / `notes` are mirrored in local state for snappy UI updates;
 * - mutations call the backend first, then patch local state on success;
 * - on failure, the local state is left untouched and the error is logged.
 *
 * Per `notebook-api.md`, notes are associated with notebooks by **id**
 * (`notebook_id`), and the full Markdown body is only available via the raw
 * endpoint — so `content` is fetched lazily on demand. Because ownership is
 * keyed by id, renaming a notebook never has to mutate the notes array.
 */
export interface NotebookListHook {
  notebooks: Notebook[];
  notes: NoteItem[];
  loading: boolean;
  error: string | null;
  getNotesByNotebookId(notebookId: string): NoteItem[];
  getNoteById(id: string): NoteItem | undefined;
  getNotebookById(id: string): Notebook | undefined;
  loadNoteContent(id: string): Promise<string>;
  /**
   * 重新拉一篇笔记的**元数据与正文** —— 外部（笔记 MCP）改过这篇笔记后用。
   *
   * 与 `loadNoteContent` 的区别：那个只换正文，这个连标题、摘要、标签一起换
   * —— MCP 的 `note_update` 也能改标题。
   */
  refreshNote(id: string): Promise<void>;
  createNotebook(name: string): Promise<Notebook>;
  renameNotebook(id: string, name: string): Promise<void>;
  deleteNotebook(id: string): Promise<void>;
  createNote(notebookId: string, title: string): Promise<NoteItem>;
  renameNote(id: string, title: string): void;
  updateNoteContent(id: string, content: string): Promise<void>;
  deleteNote(id: string): Promise<void>;
  toggleNoteStar(id: string): Promise<boolean>;
  setNoteStar(id: string, star: boolean): Promise<void>;
  moveNoteToNotebook(id: string, notebookId: string): Promise<void>;
}

export function useNotebookList(): NotebookListHook {
  const ctx = useAppContext();
  const api = useMemo(
    () => ({
      // baseApi / token 不再需要 — 数据通道走 `__qiankun__/ipc.ts` 拿主进程
      // `ipcBridge.notebooks` / `ipcBridge.notes`,内部用 `__backendPort` 直连后端。
      // 工厂签名保留 `{ baseApi; token }` 以最小化 hook 改动。
      notebooks: createNotebookApi({ baseApi: ctx.baseApi, token: ctx.token }),
      notes: createNotesApi({ baseApi: ctx.baseApi, token: ctx.token }),
    }),
    [ctx.token]
  );

  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [nbList, noteList] = await Promise.all([api.notebooks.list(), api.notes.list({})]);
        if (cancelled) return;
        setNotebooks(nbList);
        setNotes(noteList);
      } catch (e) {
        console.error('[useNotebookList] failed to load notebooks/notes', e);
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [api.notebooks, api.notes]);

  const getNotesByNotebookId = useCallback(
    (notebookId: string) => notes.filter((n) => n.notebookId === notebookId),
    [notes]
  );

  const getNoteById = useCallback((id: string) => notes.find((n) => n.id === id), [notes]);

  const getNotebookById = useCallback((id: string) => notebooks.find((n) => n.id === id), [notebooks]);

  /** Lazily fetch the full Markdown body via the raw endpoint. */
  const loadNoteContent = useCallback(
    async (id: string): Promise<string> => {
      const content = await api.notes.raw(id);
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, content } : n)));
      return content;
    },
    [api.notes]
  );

  /*
   * 重新拉一篇笔记的元数据与正文。
   *
   * 笔记 MCP 改的是**后端**那一份，而编辑器里显示的是打开笔记时拉下来的
   * 那一份 —— 两份会分叉。模型改完说「已完成更新」，用户眼前的正文却没变；
   * 更糟的是用户接着编辑保存，会把模型的修改整个盖掉。
   *
   * 元数据与正文一起换：MCP 的 note_update 也能改标题、标签。
   */
  const refreshNote = useCallback(
    async (id: string): Promise<void> => {
      const [meta, content] = await Promise.all([api.notes.get(id), api.notes.raw(id)]);
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...meta, content } : n)));
    },
    [api.notes]
  );

  const createNotebook = useCallback(
    async (name: string): Promise<Notebook> => {
      const notebook = await api.notebooks.create(name);
      setNotebooks((prev) => [...prev, notebook]);
      return notebook;
    },
    [api.notebooks]
  );

  const renameNotebook = useCallback(
    async (id: string, name: string): Promise<void> => {
      const updated = await api.notebooks.update(id, { name });
      setNotebooks((prev) => prev.map((n) => (n.id === id ? updated : n)));
    },
    [api.notebooks]
  );

  const deleteNotebook = useCallback(
    async (id: string): Promise<void> => {
      await api.notebooks.delete(id);
      setNotebooks((prev) => prev.filter((n) => n.id !== id));
      setNotes((prev) => prev.filter((n) => n.notebookId !== id));
    },
    [api.notebooks]
  );

  /** `notebookId` is the parent notebook id (ownership is resolved by id). */
  const createNote = useCallback(
    async (notebookId: string, title: string): Promise<NoteItem> => {
      const note = await api.notes.create({ notebook_id: notebookId, title, content: '' });
      setNotes((prev) => [...prev, note]);
      return note;
    },
    [api.notes]
  );

  const renameNote = useCallback(
    (id: string, title: string): void => {
      // Optimistic local update so the sidebar re-renders before the API
      // round-trip resolves. We deliberately do not await the PUT here —
      // the title appears instantly, the local state stays the source of
      // truth, and the PUT is fired-and-forgotten. If the PUT later fails
      // we revert; if it succeeds we re-attach the just-sent title (the
      // backend response may carry a stale snapshot).
      const previous = notes.find((n) => n.id === id);
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, title } : n)));
      void api.notes
        .update(id, { title })
        .then((updated) => {
          // Backend ApiNote response may not reflect our just-sent title
          // (server-side persistence can lag or read the title from a
          // header PUT doesn't refresh). Re-attach the canonical title.
          setNotes((prev) => prev.map((n) => (n.id === id ? { ...updated, title, content: n.content } : n)));
        })
        .catch((e: unknown) => {
          console.error('[useNotebookList] renameNote failed, reverting', e);
          if (previous) {
            setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, title: previous.title } : n)));
          }
        });
    },
    [api.notes, notes]
  );

  const updateNoteContent = useCallback(
    async (id: string, content: string): Promise<void> => {
      // The backend `ApiNote` response shape does not include `title` (the
      // list/get endpoints source it from a separate column / first-line
      // fallback). A concurrent `renameNote` may have already committed a
      // new title while this PUT was in flight — read the latest title from
      // the functional updater so the merged note keeps the user's just-set
      // title instead of reverting to the value captured by this closure.
      const updated = await api.notes.update(id, { content });
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...updated, title: n.title, content } : n)));
    },
    [api.notes]
  );

  const deleteNote = useCallback(
    async (id: string): Promise<void> => {
      await api.notes.delete(id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
    },
    [api.notes]
  );

  /** Toggle the star state via `POST /api/notes/{id}/star`. */
  const toggleNoteStar = useCallback(
    async (id: string): Promise<boolean> => {
      const star = await api.notes.star(id);
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, star } : n)));
      return star;
    },
    [api.notes]
  );

  /** Directly set the star state via `PUT /api/notes/{id}`. */
  const setNoteStar = useCallback(
    async (id: string, star: boolean): Promise<void> => {
      const updated = await api.notes.update(id, { star });
      setNotes((prev) => prev.map((n) => (n.id === id ? updated : n)));
    },
    [api.notes]
  );

  /**
   * 把笔记挪到另一个笔记本(右键菜单「移动到笔记本」)。
   *
   * `PUT /api/notes/{id}` 的 `notebook_id` 是三态:省略=保持、null=清空归属、
   * 字符串=设为该 id。这里只传 id,其余字段(标题 / 正文)不动。
   *
   * 后端返回的 note 不带正文,合并时保留本地已加载的正文,免得编辑器内容被清空。
   */
  const moveNoteToNotebook = useCallback(
    async (id: string, notebookId: string): Promise<void> => {
      const updated = await api.notes.update(id, { notebook_id: notebookId });
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...updated, title: n.title, content: n.content } : n)));
    },
    [api.notes]
  );

  return {
    notebooks,
    notes,
    loading,
    error,
    getNotesByNotebookId,
    getNoteById,
    getNotebookById,
    loadNoteContent,
    refreshNote,
    createNotebook,
    renameNotebook,
    deleteNotebook,
    createNote,
    renameNote,
    updateNoteContent,
    deleteNote,
    toggleNoteStar,
    setNoteStar,
    moveNoteToNotebook,
  };
}
