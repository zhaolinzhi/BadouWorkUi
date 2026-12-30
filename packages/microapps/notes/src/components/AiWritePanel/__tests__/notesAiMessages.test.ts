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

  it('工具执行中 / 失败只在最后一条上标出来', () => {
    // 模型调工具时既没有正文也没有思考 —— 界面要据此提示「正在调用工具」，
    // 否则只剩一个走秒的计时器，看着像卡死。
    const running = toNotesAiListMessages(
      [{ role: 'assistant', content: '', thinking: '让我先看看目录', toolStatus: 'running' }],
      true,
      []
    );
    expect(running[0].toolActive).toBe(true);
    expect(running[0].toolFailed).toBe(false);

    const failed = toNotesAiListMessages([{ role: 'assistant', content: '', toolStatus: 'error' }], true, []);
    expect(failed[0].toolFailed).toBe(true);
    expect(failed[0].toolActive).toBe(false);

    // 已经结束的那一轮不该再显示工具提示。
    const done = toNotesAiListMessages([{ role: 'assistant', content: '答', toolStatus: 'running' }], false, []);
    expect(done[0].toolActive).toBe(false);
  });

  it('一轮结束了但一个字都没生成 —— 标出来，别让用户干等', () => {
    // 模型只思考、正文一个字没给 —— 界面上要说明白，否则用户以为还在生成，
    // 会把同样的问题再发一遍。
    const empty = toNotesAiListMessages(
      [{ role: 'assistant', content: '', thinking: '让我先看看目录' }],
      false,
      [],
      'done'
    );
    expect(empty[0].empty).toBe(true);

    // 生成中不算空（还没结束呢）。
    const streaming = toNotesAiListMessages([{ role: 'assistant', content: '' }], true, [], 'streaming');
    expect(streaming[0].empty).toBe(false);

    // 出错 / 中止不算空 —— 那是另一回事，各有各的提示。
    const failed = toNotesAiListMessages([{ role: 'assistant', content: '' }], false, [], 'error');
    expect(failed[0].empty).toBe(false);
    const aborted = toNotesAiListMessages([{ role: 'assistant', content: '' }], false, [], 'aborted');
    expect(aborted[0].empty).toBe(false);

    // 有正文的不算空。
    const answered = toNotesAiListMessages([{ role: 'assistant', content: '答' }], false, [], 'done');
    expect(answered[0].empty).toBe(false);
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

  it('恢复历史（thinking 与正文是两条 assistant）后，新一轮仍拿到当轮选区', () => {
    /*
     * 共享层 `readHistoryMessages` 会把 thinking 与正文分成两条 assistant 消息
     * —— 历史变成 [user, assistant(thinking), assistant(text)]，3 条消息只对应
     * 1 轮。按「下标 ÷ 2」算轮次会把第 2 轮算成第 3 轮 → 选区错位/丢失。
     */
    const history: Array<{ role: 'user' | 'assistant'; content: string; thinking?: string }> = [
      { role: 'user', content: '上次问的' },
      { role: 'assistant', content: '', thinking: '思考过程' },
      { role: 'assistant', content: '上次的回答' },
    ];
    const round1: NoteSelection = { text: '第一轮选区', range: null };
    const round2: NoteSelection = { text: '第二轮选区', range: null };

    // 恢复历史后用户又问了一轮 —— 消息列表变成 5 条、2 轮。
    const messages = [...history, { role: 'user' as const, content: '这次问的' }];
    const list = toNotesAiListMessages(messages, true, [round1, round2]);

    // 历史那轮拿第一轮的选区，新一轮拿第二轮的选区。
    expect(list[0].selection).toBe(round1);
    expect(list[1].selection).toBe(round1);
    expect(list[2].selection).toBe(round1);
    expect(list[3].selection).toBe(round2);
  });
});

describe('工具名透传', () => {
  it('适配层把后端给的 toolName 带出来', () => {
    const messages = [
      { role: 'user' as const, content: '问题' },
      { role: 'assistant' as const, content: '正文', toolName: 'notes-server.query_note' },
    ];

    const list = toNotesAiListMessages(messages, false, [], 'done');

    expect(list[1].toolName).toBe('notes-server.query_note');
  });

  it('没有工具名时是 undefined —— 界面回退到通用文案', () => {
    const messages = [
      { role: 'user' as const, content: '问题' },
      { role: 'assistant' as const, content: '正文' },
    ];

    const list = toNotesAiListMessages(messages, false, [], 'done');

    expect(list[1].toolName).toBeUndefined();
  });
});
