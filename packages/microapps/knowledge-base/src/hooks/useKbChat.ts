/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库问答流 hook。
 *
 * 分两层：
 * - **传输层**（`useKbChatTransport`）：把 AIPaaS 的 SSE 协议翻译成共享层
 *   认识的增量。只认协议，不认界面。
 * - **状态机**（`useAiReply`，来自 `@aionui/ui`）：消息列表、状态流转、停止、
 *   重新生成、新会话。三个 AI 模块共用这一份。
 *
 * 本文件把两层接起来，并保留知识库页面熟悉的返回形状。
 *
 * 接口：`GET {AIPAAS_BASE_URL}/project/aiknowledge/aiknowledgebasechat/chatStream`
 *   Accept: text/event-stream
 *   Query: knowledgeBaseId / userMessage / threadId / modelCode /
 *          searchType / enableRerank / minRelevance
 *
 * SSE 协议
 * ========
 * - 每条消息的 `data` 是 Base64，解码（base64DecodeUnicode）后是 JSON：
 *     { done: boolean, message: { content: string } }
 *   `event:` 字段决定这段内容是什么：
 *     - 没写 event（或 `message`）→ 正文增量
 *     - `thinking`             → 思考过程增量
 * - 结束标记：data 原样等于字符串 `Data pushed successfully.`（不带 event）
 * - `done: true` 是最终包
 *
 * 错误处理：断流时若已经收到过正文，共享层状态机会把该消息标成「连接中断」
 * 而不是报错 —— 所以传输层只需要把异常原样抛出去。
 */

import {
  useAiReply,
  type AiReplyDelta,
  type AiReplyError,
  type AiReplyMessage,
  type AiReplyStatus,
  type AiReplyTransport,
} from '@aionui/ui';
import { emitAuthExpired } from '@aionui/microapp-shared';
import { useCallback, useMemo, useRef } from 'react';
import { AIPAAS_BASE_URL } from '../utils/api';
import { base64DecodeUnicode, parseSseStream } from '../utils/sse';

export type UseKbChatOptions = {
  kbId: string;
  token: string | null | undefined;
  /** 选中的模型 code —— 作为 modelCode 发给后端。 */
  modelCode?: string;
  /**
   * 检索方式 —— 作为 searchType 发给后端。
   *
   * 1 语义检索 / 2 全文检索 / 3 混合检索（见「检索方式」选择器）。
   */
  searchType?: string;
};

export type KbChatStatus = AiReplyStatus;

export type KbChatError = AiReplyError;

export type KbChatMessage = AiReplyMessage;

export type UseKbChatResult = {
  status: KbChatStatus;
  messages: KbChatMessage[];
  send: (question: string) => Promise<void>;
  abort: () => void;
  regenerate: () => Promise<void>;
  reset: () => void;
  lastError?: KbChatError;
};

const newThreadId = (): string => {
  // 与既有约定一致：前端用 Math.random().toString(36).substring(2) 生成。
  return Math.random().toString(36).substring(2);
};

/**
 * 判断一个异常是不是「我们自己主动中止」的。
 *
 * 只看 `name` —— 不看 `instanceof DOMException`：jsdom 的 DOMException 与
 * undici 抛的那个不是同一个类，`instanceof` 在测试环境里会漏判，
 * 于是「用户点了停止」会被当成「连接断了」。
 */
const isAbortError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';

/** 结束标记：后端推完时发的原样字符串。 */
const END_MARKER = 'Data pushed successfully.';

/** 解码一个 SSE data：结束标记原样返回，否则按 base64(JSON) 解析。 */
type ParsedChunk =
  | { kind: 'end' }
  | { kind: 'content'; text: string; done: boolean }
  | { kind: 'unparseable'; raw: string };

const decodeChunk = (raw: string): ParsedChunk => {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'unparseable', raw: trimmed };
  if (trimmed === END_MARKER) return { kind: 'end' };

  /*
   * 协议规定 data 是 base64(JSON)。但万一后端某一帧直接推了明文 JSON，
   * 也不该把整条流带崩 —— 解不出来就按原文再试一次。
   */
  const candidates: string[] = [];
  try {
    candidates.push(base64DecodeUnicode(trimmed));
  } catch {
    // 不是合法 base64 —— 下面按原文试。
  }
  candidates.push(trimmed);

  for (const candidate of candidates) {
    const text = candidate.trim();
    if (text === END_MARKER) return { kind: 'end' };
    try {
      const json = JSON.parse(text) as {
        done?: boolean;
        message?: { content?: string };
      };
      if (!json || typeof json !== 'object') continue;
      return {
        kind: 'content',
        text: json.message?.content ?? '',
        done: json.done === true,
      };
    } catch {
      // 试下一个候选。
    }
  }
  return { kind: 'unparseable', raw: trimmed };
};

/**
 * 知识库问答的传输层。
 *
 * 只做协议翻译：请求参数、SSE 帧解析、401 处理。消息列表与状态流转交给共享层。
 *
 * @param options 知识库 id / 鉴权 token / 模型 / 检索方式
 * @returns 一个 `AiReplyTransport` —— 交给共享层的 `useAiReply` 驱动。
 */
export const useKbChatTransport = ({ kbId, token, modelCode, searchType }: UseKbChatOptions): AiReplyTransport => {
  /** 会话标识 —— 「新会话」时换新的。 */
  const threadIdRef = useRef(newThreadId());

  /**
   * 没登录就发不出去 —— 在进入会话之前就拦掉，
   * 不留下「问句 + 空回答」两条消息。
   */
  const canStart = useCallback(() => {
    if (token) return undefined;
    return { code: 'no_token', message: 'Please sign in first' };
  }, [token]);

  const run = useCallback(
    async ({
      question,
      signal,
      onDelta,
    }: {
      question: string;
      signal: AbortSignal;
      onDelta: (delta: AiReplyDelta) => void;
    }) => {
      if (!token) {
        throw { code: 'no_token', message: 'Please sign in first' };
      }

      const params = new URLSearchParams({
        knowledgeBaseId: kbId,
        userMessage: question,
        threadId: threadIdRef.current,
        searchType: searchType ?? '1',
        enableRerank: '0',
        minRelevance: '0.5',
        ...(modelCode ? { modelCode } : {}),
      });

      let response: Response;
      try {
        response = await fetch(`${AIPAAS_BASE_URL}/project/aiknowledge/aiknowledgebasechat/chatStream?${params}`, {
          method: 'GET',
          headers: { Token: token, Accept: 'text/event-stream' },
          credentials: 'include',
          signal,
        });
      } catch (err) {
        // 主动 abort：AbortError —— 原样抛，共享层据此判定为「已中止」。
        if (isAbortError(err)) throw err;
        throw { code: 'network', message: err instanceof Error ? err.message : 'network' };
      }

      if (response.status === 401) {
        emitAuthExpired('knowledge-base');
        throw { code: 'http', message: `HTTP ${response.status}` };
      }
      if (!response.ok || !response.body) {
        throw { code: 'http', message: `HTTP ${response.status}` };
      }

      try {
        for await (const evt of parseSseStream(response.body)) {
          const parsed = decodeChunk(evt.data);

          if (parsed.kind === 'end') return;
          if (parsed.kind === 'unparseable') continue;

          if (evt.event === 'thinking') {
            onDelta({ kind: 'thinking', text: parsed.text });
          } else {
            onDelta({ kind: 'content', text: parsed.text });
          }
          if (parsed.done) return;
        }
        // 流正常读完（后端没推结束标记也算走完）。
      } catch (err) {
        if (isAbortError(err)) throw err;
        // 断流：共享层根据「是否已收到正文」决定报错还是标记中断。
        throw { code: 'incomplete', message: err instanceof Error ? err.message : 'stream ended early' };
      }
    },
    [kbId, token, modelCode, searchType]
  );

  return useMemo(
    () => ({
      canStart,
      run,
      reset: () => {
        threadIdRef.current = newThreadId();
      },
    }),
    [canStart, run]
  );
};

/**
 * 知识库问答流 —— 传输层 + 共享状态机。
 *
 * 返回形状与共享层的 `useAiReply` 一致，只把 `error` 改名成 `lastError`
 * （页面里已经这么叫，改名会牵动页面与测试，没有收益）。
 */
export const useKbChat = (options: UseKbChatOptions): UseKbChatResult => {
  const transport = useKbChatTransport(options);
  const session = useAiReply({ transport });

  return {
    status: session.status,
    messages: session.messages,
    send: session.send,
    abort: session.abort,
    regenerate: session.regenerate,
    reset: session.reset,
    lastError: session.error,
  };
};

export default useKbChat;
