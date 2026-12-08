/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 消息适配层（notesAiMessages）的缓存行为 —— `AiWriteTurn` 的 `React.memo` 依赖
 * 它：历史消息的对象身份稳定，memo 的浅比较才会命中。
 *
 * 锁三件事：
 *   1. 同一历史消息两次转换拿到**同一份**适配对象（缓存命中）；
 *   2. 最后一条每次重建（流式状态位在变，不能复用旧对象）；
 *   3. 消息从「最后一条」变成「历史条」时重建 —— 不残留过期的 `isLast`。
 */
import { describe, expect, it } from 'vitest';

import { toNotesAiListMessages } from '../notesAiMessages';
import type { NoteSelection } from '../../VditorEditor';

/** 造一条会话消息 —— 只要 `AiReplyMessage` 的结构子集即可。 */
const msg = (role: 'user' | 'assistant', content: string): { role: 'user' | 'assistant'; content: string } => ({
  role,
  content,
});

describe('toNotesAiListMessages 适配缓存', () => {
  it('历史消息两次转换返回同一份适配对象（缓存命中）', () => {
    const m0 = msg('user', '问');
    const m1 = msg('assistant', '答');
    const m2 = msg('user', '追问');

    // 三条消息 —— m1 是历史条（m2 才是最后一条，每帧重建）。
    const first = toNotesAiListMessages([m0, m1, m2], false, []);
    const second = toNotesAiListMessages([m0, m1, m2], false, []);

    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
  });

  it('最后一条每次重建 —— 流式状态位变了不能复用旧对象', () => {
    const m0 = msg('user', '问');
    const m1 = msg('assistant', '答');

    const idle = toNotesAiListMessages([m0, m1], false, []);
    const streaming = toNotesAiListMessages([m0, m1], true, []);

    // m1 是最后一条 —— 必须重建。
    expect(streaming[1]).not.toBe(idle[1]);
    expect(streaming[1].streaming).toBe(true);
    expect(streaming[0]).toBe(idle[0]);
  });

  it('消息从最后一条变成历史条时重建，不残留过期的 isLast', () => {
    const m0 = msg('user', '问');
    const m1 = msg('assistant', '答');

    // 先把 m1 当最后一条走一轮（流式态，未进缓存）。
    toNotesAiListMessages([m0, m1], true, []);

    // m1 变成历史条 —— 必须重建（isLast=false），不能从缓存拿到过期的 true。
    const grown = toNotesAiListMessages([m0, m1, msg('user', '追问')], false, []);
    expect(grown[1].isLast).toBe(false);
    expect(grown[1].streaming).toBe(false);
  });

  it('selection 随轮次快照固定，缓存命中后保持一致', () => {
    const m0 = msg('user', '问');
    const m1 = msg('assistant', '答');
    const selection: NoteSelection = { text: '引用', range: null };

    const first = toNotesAiListMessages([m0, m1], false, [selection]);
    const second = toNotesAiListMessages([m0, m1], false, [selection]);

    expect(second[1].selection).toBe(selection);
    expect(second[1].selection).toBe(first[1].selection);
  });
});
