/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * shell → 笔记微应用「打开指定笔记」的一次性投递。
 *
 * shell 在文件树右键「添加到笔记」创建成功后：先把笔记 id 写进 localStorage
 * 键（笔记微应用此时通常还没挂载 → 靠这份兜底投递），再通过跨应用事件总线发
 * `notes:open-note` 事件（微应用已挂载时立刻生效），最后跳转 `/notes`。
 *
 * 两条通道共用同一份约定；改动需同步
 * `packages/desktop/src/renderer/pages/conversation/explorer/ExplorerContainer.tsx`。
 */

export const NOTES_OPEN_NOTE_EVENT = 'notes:open-note';
export const NOTES_OPEN_NOTE_KEY = 'aionui_notes_open_note';

/** 取走待打开的笔记 id（一次性的：读到即删）。 */
export const takePendingOpenNote = (): string | null => {
  try {
    const id = localStorage.getItem(NOTES_OPEN_NOTE_KEY);
    if (id) localStorage.removeItem(NOTES_OPEN_NOTE_KEY);
    return id || null;
  } catch {
    return null;
  }
};

type ListenableContext = {
  on: (event: string, handler: (payload: unknown) => void) => () => void;
};

/**
 * 订阅 shell 发来的「打开笔记」事件。返回解订函数。
 *
 * 收到事件时顺手清掉 localStorage 里的兜底投递，避免下次打开笔记页时重复
 * 消费同一篇笔记。
 */
export const subscribeOpenNote = (ctx: ListenableContext, onOpen: (noteId: string) => void): (() => void) =>
  ctx.on(NOTES_OPEN_NOTE_EVENT, (payload) => {
    const noteId = (payload as { noteId?: unknown } | null | undefined)?.noteId;
    if (typeof noteId !== 'string' || !noteId) return;
    try {
      localStorage.removeItem(NOTES_OPEN_NOTE_KEY);
    } catch {
      // 存储不可用时忽略：事件通道本身已经拿到 id。
    }
    onOpen(noteId);
  });
