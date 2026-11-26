/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库问答流 hook（**渲染进程直连** SSE）。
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
 * 错误处理：断流时若已经收到过正文，标记「连接中断」（文案由页面用 i18n 渲染）；
 * 否则显示兜底错误。
 */

import { emitAuthExpired } from '@aionui/microapp-shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AIPAAS_BASE_URL } from '../utils/api';
import { base64DecodeUnicode, parseSseStream, type SseEvent } from '../utils/sse';

export type KbChatRole = 'user' | 'assistant';
export type KbChatStatus = 'idle' | 'streaming' | 'done' | 'aborted' | 'error';

export type KbChatMessage = {
  role: KbChatRole;
  content: string;
  /** 思考过程（只 assistant 有）；按 SSE 的 thinking 事件增量拼接。 */
  thinking?: string;
  /** 思考是否还在生成（控制折叠面板的转圈 / Brain 图标）。 */
  thinkingActive?: boolean;
  /**
   * 断流标记 —— 已经收到过正文但连接提前断了。
   *
   * 由页面渲染成「连接中断」提示（文案走 i18n），hook 本身不塞文案。
   */
  interrupted?: boolean;
};

export type KbChatError = { code: string; message: string };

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

export type UseKbChatResult = {
  status: KbChatStatus;
  messages: KbChatMessage[];
  send: (question: string) => Promise<void>;
  /** 重新生成上一轮回答 —— 替换掉那一轮，不追加。 */
  regenerate: () => Promise<void>;
  abort: () => void;
  /** 新会话：清空消息与错误，换新的 threadId。 */
  reset: () => void;
  lastError?: KbChatError;
};

const newThreadId = (): string => {
  // 与既有约定一致：前端用 Math.random().toString(36).substring(2) 生成。
  return Math.random().toString(36).substring(2);
};

/** 结束标记：后端推完时发的原样字符串。 */
const END_MARKER = 'Data pushed successfully.';

/**
 * 判断一个异常是不是「我们自己主动中止」的。
 *
 * 只看 `name` —— 不看 `instanceof DOMException`：jsdom 的 DOMException 与
 * undici 抛的那个不是同一个类，`instanceof` 在测试环境里会漏判，
 * 于是「用户点了停止」会被当成「连接断了」。
 */
const isAbortError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';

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

export const useKbChat = ({ kbId, token, modelCode, searchType }: UseKbChatOptions): UseKbChatResult => {
  const [status, setStatus] = useState<KbChatStatus>('idle');
  const [messages, setMessages] = useState<KbChatMessage[]>([]);
  const [lastError, setLastError] = useState<KbChatError | undefined>();

  const requestIdRef = useRef<string | null>(null);
  const lastQuestionRef = useRef<string | null>(null);
  /** 是否已经收到过正文 —— 断流时决定追加「连接中断」还是显示兜底错误。 */
  const receivedContentRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const threadIdRef = useRef<string>(newThreadId());
  const tokenRef = useRef<string | null | undefined>(token);
  tokenRef.current = token;
  const kbIdRef = useRef<string>(kbId);
  kbIdRef.current = kbId;
  const modelCodeRef = useRef<string>(modelCode ?? '');
  modelCodeRef.current = modelCode ?? '';
  const searchTypeRef = useRef<string>(searchType ?? '1');
  searchTypeRef.current = searchType ?? '1';

  const patchAssistant = useCallback((patch: Partial<KbChatMessage>) => {
    setMessages((prev) => {
      const next = prev.slice();
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === 'assistant') {
          next[i] = { ...next[i], ...patch };
          break;
        }
      }
      return next;
    });
  }, []);

  const appendAssistantText = useCallback((piece: string) => {
    // 空片段不算「已经收到正文」—— 断流时仍按「什么都没收到」处理。
    if (piece) receivedContentRef.current = true;
    setMessages((prev) => {
      const next = prev.slice();
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === 'assistant') {
          next[i] = { ...next[i], content: next[i].content + piece };
          break;
        }
      }
      return next;
    });
  }, []);

  const appendThinking = useCallback((piece: string) => {
    setMessages((prev) => {
      const next = prev.slice();
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === 'assistant') {
          next[i] = { ...next[i], thinking: (next[i].thinking ?? '') + piece, thinkingActive: true };
          break;
        }
      }
      return next;
    });
  }, []);

  /** 处理一帧 SSE。 */
  const handleEvent = useCallback(
    (evt: SseEvent) => {
      const isThinking = evt.event === 'thinking';
      const parsed = decodeChunk(evt.data);

      if (parsed.kind === 'end') {
        patchAssistant({ thinkingActive: false });
        setStatus('done');
        return;
      }
      if (parsed.kind === 'unparseable') return;

      if (isThinking) {
        appendThinking(parsed.text);
      } else {
        // 正文一开始，思考就告一段落（折叠面板由「生成中」变「已完成」）。
        if (parsed.text) patchAssistant({ thinkingActive: false });
        appendAssistantText(parsed.text);
      }
      if (parsed.done) {
        patchAssistant({ thinkingActive: false });
        setStatus('done');
      }
    },
    [appendAssistantText, appendThinking, patchAssistant]
  );

  const runStream = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;
      const currentToken = tokenRef.current;
      if (!currentToken) {
        setLastError({ code: 'no_token', message: 'Please sign in first' });
        setStatus('error');
        return;
      }

      // 上一轮还在跑就先中止（与旧实现一致）。
      abortControllerRef.current?.abort();

      const requestId = newThreadId();
      requestIdRef.current = requestId;
      lastQuestionRef.current = trimmed;
      receivedContentRef.current = false;
      setMessages((prev) => [
        ...prev,
        { role: 'user', content: trimmed },
        // 先放一条空 assistant；思考面板在有 thinking 事件后才出现。
        { role: 'assistant', content: '', thinking: '', thinkingActive: true },
      ]);
      setStatus('streaming');
      setLastError(undefined);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const params = new URLSearchParams({
        knowledgeBaseId: kbIdRef.current,
        userMessage: trimmed,
        threadId: threadIdRef.current,
        searchType: searchTypeRef.current,
        enableRerank: '0',
        minRelevance: '0.5',
        ...(modelCodeRef.current ? { modelCode: modelCodeRef.current } : {}),
      });

      let response: Response;
      try {
        response = await fetch(`${AIPAAS_BASE_URL}/project/aiknowledge/aiknowledgebasechat/chatStream?${params}`, {
          method: 'GET',
          headers: { Token: currentToken, Accept: 'text/event-stream' },
          credentials: 'include',
          signal: controller.signal,
        });
      } catch (err) {
        // 主动 abort：AbortError
        if (isAbortError(err)) {
          if (requestIdRef.current === requestId) setStatus('aborted');
          return;
        }
        setLastError({ code: 'network', message: err instanceof Error ? err.message : 'network' });
        setStatus('error');
        return;
      }

      if (response.status === 401) {
        emitAuthExpired('knowledge-base');
        setLastError({ code: 'http', message: `HTTP ${response.status}` });
        setStatus('error');
        return;
      }
      if (!response.ok || !response.body) {
        setLastError({ code: 'http', message: `HTTP ${response.status}` });
        setStatus('error');
        return;
      }

      try {
        for await (const evt of parseSseStream(response.body)) {
          if (requestIdRef.current !== requestId) return; // 被新请求取代
          handleEvent(evt);
        }
        // 流正常读完。
        if (requestIdRef.current === requestId) {
          patchAssistant({ thinkingActive: false });
          setStatus('done');
        }
      } catch (err) {
        if (isAbortError(err)) {
          if (requestIdRef.current === requestId) setStatus('aborted');
          return;
        }
        // 断流：有内容就标记「连接中断」，没有就兜底错误。
        if (receivedContentRef.current) {
          patchAssistant({ thinkingActive: false, interrupted: true });
          setStatus('done');
        } else {
          setLastError({
            code: 'incomplete',
            message: err instanceof Error ? err.message : 'stream ended early',
          });
          setStatus('error');
        }
      }
    },
    [handleEvent, patchAssistant]
  );

  const send = useCallback(
    async (question: string) => {
      await runStream(question);
    },
    [runStream]
  );

  const abort = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  /**
   * 重新生成：先把消息截到最后一条 user 之前（删掉这一轮 user+assistant），
   * 再重发那个问题 —— 视觉上是「替换」不是「追加」。
   */
  const regenerate = useCallback(async () => {
    const question = lastQuestionRef.current;
    if (!question) return;
    setMessages((prev) => {
      const lastUser = prev.map((m) => m.role).lastIndexOf('user');
      return lastUser === -1 ? [] : prev.slice(0, lastUser);
    });
    await runStream(question);
  }, [runStream]);

  const reset = useCallback(() => {
    abortControllerRef.current?.abort();
    requestIdRef.current = null;
    lastQuestionRef.current = null;
    receivedContentRef.current = false;
    threadIdRef.current = newThreadId();
    setMessages([]);
    setStatus('idle');
    setLastError(undefined);
  }, []);

  // 卸载时中止进行中的请求（fetch 流要靠 AbortController 收尾）。
  useEffect(() => {
    return () => abortControllerRef.current?.abort();
  }, []);

  return { status, messages, send, regenerate, abort, reset, lastError };
};
