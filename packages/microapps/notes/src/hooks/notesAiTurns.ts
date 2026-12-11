/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的**轮次契约** —— 一轮 = 一个 user 消息；thinking 与正文同属那一轮。
 *
 * 为什么不能用「消息数 ÷ 2」：恢复历史时共享层的 `readHistoryMessages` 会把
 * thinking 与正文分成两条 assistant 消息，历史于是变成
 * `[user, assistant(thinking), assistant(text)]` —— 3 条消息只对应 1 轮。
 * 按下标 ÷ 2 算，第 2 轮会被算成第 3 轮，新一轮的引用选区因此错位甚至丢失。
 *
 * **这份实现是唯一的一份**：hook 恢复历史时用它给 `turnSelections` 补位，
 * 面板侧的适配层（`components/AiWritePanel/notesAiMessages.ts`）也从这里 import
 * 同一个函数取当轮选区 —— 两边各写一遍的话，早晚会漂移（I-1 就是这么来的）。
 *
 * 单独成模块而不是放在 hook 里：组件侧的适配层不该依赖一个会被整模块 mock
 * 掉的 hook（测试里 mock 掉它就会连带丢掉这个契约函数）。
 */

import type { AiReplyMessage } from '@aionui/ui';

/** 每条消息属于第几轮 —— 下标与 `messages` 一一对应。 */
export const notesAiTurnIndex = (messages: AiReplyMessage[]): number[] => {
  const indexes: number[] = [];
  let turnsStarted = 0;
  for (const message of messages) {
    if (message.role === 'user') {
      // user 消息开启一轮。
      indexes.push(turnsStarted);
      turnsStarted += 1;
    } else {
      // assistant 消息归属它前面那个 user 开启的轮次。
      indexes.push(Math.max(0, turnsStarted - 1));
    }
  }
  return indexes;
};

/** 一共几轮 —— 轮次数 = user 消息数。 */
export const notesAiTurnCount = (messages: AiReplyMessage[]): number =>
  messages.reduce((count, message) => (message.role === 'user' ? count + 1 : count), 0);
