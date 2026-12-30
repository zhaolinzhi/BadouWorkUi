/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的会话消息 → 共享层 `AiMessageList` 的消息形状。
 *
 * 与问知识库的适配层同思路：共享层的列表容器**只按 `type` 分发**，不认任何
 * 消息语义 —— 这里把 `AiReplyMessage`（role + content + thinking）转成它认得的
 * 形状，并挂上渲染需要的几个状态位。
 */

import type { AiReplyMessage, AiReplyStatus, AiTextMessage } from '@aionui/ui';

import type { NotesAiTurnSelection } from '../../hooks/notesAiSelection';
import { notesAiTurnIndex } from '../../hooks/notesAiTurns';

export type NotesAiListMessage = AiTextMessage & {
  /** 列表容器的分发类型 —— 帮写只有「正文 + 思考」这一种。 */
  type: 'text';
  /** 该消息在会话中的序号 —— 渲染器用它拼 turn 的 testid。 */
  index: number;
  /** 会话角色。 */
  role: 'user' | 'assistant';
  /** 正文原文（未经打字机裁剪）。 */
  rawContent: string;
  /** 思考过程 —— 与正文同属一条消息。 */
  thinking?: string;
  /** 思考是否仍在进行。 */
  thinkingActive?: boolean;
  /** 已收到正文但连接提前断了。 */
  interrupted?: boolean;
  /**
   * 工具正在执行 —— 模型说「我去查一下」之后会去调工具，这段时间既没有正文
   * 也没有思考。没有这个提示，界面看起来就是卡住了。
   */
  toolActive?: boolean;
  /** 工具以 error / canceled 告终 —— 明确告诉用户「没成功」，而不是干等。 */
  toolFailed?: boolean;
  /**
   * 正在执行的工具名 —— 后端 `tool_call` 帧给的。
   *
   * 没有时界面回退到通用文案（「正在调用工具…」）。
   */
  toolName?: string;
  /**
   * 这一轮结束了，但**一个字都没生成**（只有思考、或者什么都没有）。
   *
   * 界面上不能就这么空着 —— 用户看着「思考完成」不知道是还在想还是没戏了，
   * 只能再发一遍（于是同一条问句出现两次）。
   */
  empty?: boolean;
  /** 是否是正在流式生成的最后一条消息（打字机只在生成中工作）。 */
  streaming: boolean;
  /** 正在生成、但一个字都还没收到 —— 显示「正在生成回答…」。 */
  loading: boolean;
  /**
   * 这一轮引用的选区 —— 消息流里要显示「引用了哪一段」，
   * 「替换选中内容 / 插入下方」也要用它（`range` 只有会话内才有）。
   */
  selection: NotesAiTurnSelection | null;
  /** 是否最后一条消息 —— 「重新生成」只在这里出现。 */
  isLast: boolean;
};

/**
 * 历史消息的适配缓存 —— key 是 `AiReplyMessage` 本体。
 *
 * `useAiReply` 每次流式帧都用 `slice()` 更新列表：未变的消息**保持对象身份**，
 * 只有最后一条是新对象。命中缓存就能给 `AiWriteTurn`（`React.memo`）传同一份
 * props —— 否则适配层每帧 map 出全新对象，memo 的浅比较必失败，历史 turn 还是
 * 每帧照常重渲染。
 *
 * 什么能进缓存、什么不能：
 * - `isLast` / `streaming` / `loading` 只对**最后一条**有意义，且每帧都在变 ——
 *   最后一条每次重建、不进缓存（旧条目随对象 GC，不会留下过期的 `isLast`）；
 * - 非最后一条：`isLast=false`、`streaming=false` 恒定，`selection` 随轮次固定
 *   （会话内轮次只增不减，同一消息的轮次不会变）—— 缓存安全。
 */
const listMessageCache = new WeakMap<AiReplyMessage, NotesAiListMessage>();

/** 拼一条适配消息（不查缓存）。 */
const buildListMessage = (
  message: AiReplyMessage,
  index: number,
  isLast: boolean,
  isStreaming: boolean,
  selection: NotesAiTurnSelection | null,
  empty: boolean
): NotesAiListMessage => ({
  id: `notes-ai-${index}`,
  type: 'text',
  position: message.role === 'user' ? 'right' : 'left',
  index,
  role: message.role,
  rawContent: message.content,
  content: { content: message.content },
  thinking: message.thinking,
  thinkingActive: message.thinkingActive,
  interrupted: message.interrupted,
  streaming: isStreaming && isLast,
  loading: isStreaming && isLast && !message.content && !message.thinking,
  toolActive: isStreaming && isLast && message.toolStatus === 'running',
  toolFailed: isStreaming && isLast && (message.toolStatus === 'error' || message.toolStatus === 'canceled'),
  toolName: message.toolName,
  empty,
  selection,
  isLast,
});

/**
 * 把会话消息转成列表容器认得的形状。
 *
 * @param messages 会话消息（`useNotesAiConversation` 的返回值）
 * @param isStreaming 当前是否正在生成
 * @param turnSelections 每一轮发问时的选区（与轮次一一对应）
 */
export const toNotesAiListMessages = (
  messages: AiReplyMessage[],
  isStreaming: boolean,
  turnSelections: Array<NotesAiTurnSelection | null>,
  /** 当前会话状态 —— 「中止 / 出错」时不算「没生成内容」。 */
  status: AiReplyStatus = 'idle'
): NotesAiListMessage[] => {
  const lastIndex = messages.length - 1;
  // 轮次序号按 user 消息计 —— 实现只有一份，在 hook 里（notesAiTurnIndex）。
  const turnIndexes = notesAiTurnIndex(messages);
  /** 这一轮是不是「结束了但什么也没生成」。 */
  const isEmptyAnswer = (message: AiReplyMessage): boolean =>
    message.role === 'assistant' &&
    !isStreaming &&
    status !== 'aborted' &&
    status !== 'error' &&
    // 有思考但没正文也算 —— 模型想完了却什么都没给出来（截图里那种）。
    !message.content &&
    !message.interrupted;
  return messages.map((message, index) => {
    const isLast = index === lastIndex;
    const selection = turnSelections[turnIndexes[index]] ?? null;
    const empty = isEmptyAnswer(message);
    // 最后一条：状态位每帧都变 —— 必须重建，不进缓存。
    if (isLast) return buildListMessage(message, index, true, isStreaming, selection, empty);
    const cached = listMessageCache.get(message);
    if (cached) return cached;
    const built = buildListMessage(message, index, false, false, selection, empty);
    listMessageCache.set(message, built);
    return built;
  });
};
