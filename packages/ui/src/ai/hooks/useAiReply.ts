/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 一次 AI 回复的统一状态机。
 *
 * 状态机只管「消息列表 + 状态流转 + 停止 + 重新生成」，**不懂任何后端协议** ——
 * 字节怎么来是 transport 的事（见 {@link AiReplyTransport}）。这样同一个界面
 * 可以挂在不同后端上：知识库问答走 AIPaaS 的 SSE，AI 帮写将来走别家接口，
 * 界面上层完全一样。
 *
 * 交互约定（三个模块共用这一套，界面表现才一致）
 * ============================================
 * 1. 发问 → 立刻追加一条 user 消息 + 一条空的 assistant 占位。
 * 2. 正文增量 → 追加到 assistant 消息；思考增量 → 追加到 `thinking`。
 * 3. 正文一开始，思考就告一段落（`thinkingActive` 转 false）—— 两段内容
 *    不会同时增长。
 * 4. 正常结束 → `done`。
 * 5. 用户点停止 → `aborted`。
 * 6. 出错：
 *    - **一个字都没收到** → `error`，把 transport 抛出的错误原样带出去。
 *    - **已经收到过正文** → 不报错，转 `done` 并给消息打 `interrupted` 标记 ——
 *      用户已经看到半截答案了，再弹一个「失败」只会让人以为前面的也没了。
 * 7. 重新生成 → 替换掉上一轮（不是追加）。
 * 8. 新会话 → 清空消息，并让 transport 换一个新的会话标识。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { AiReplyError, AiReplyMessage, AiReplyStatus, AiReplyTransport } from '../types';

export type UseAiReplyOptions = {
  /** 传输层 —— 把某个后端的协议翻译成增量。 */
  transport: AiReplyTransport;
};

export type UseAiReplyResult = {
  /** 当前状态。 */
  status: AiReplyStatus;
  /** 消息列表（user / assistant 交替）。 */
  messages: AiReplyMessage[];
  /** 出错信息 —— 只在 `status === 'error'` 时有值。 */
  error?: AiReplyError;
  /** 发问。空问题不发请求。 */
  send: (question: string) => Promise<void>;
  /** 停止生成。 */
  abort: () => void;
  /** 重新生成上一轮 —— 替换，不是追加。 */
  regenerate: () => Promise<void>;
  /** 新会话 —— 清空消息并换新的会话标识。 */
  reset: () => void;
  /**
   * 用一批消息**替换**当前消息列表 —— 恢复后端历史时用。
   *
   * 状态机自己维护消息列表，外部无法直接塞进去；这条是唯一的入口。
   */
  replaceMessages: (messages: AiReplyMessage[]) => void;
};

const isAbortError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';

const toReplyError = (err: unknown): AiReplyError => {
  if (typeof err === 'object' && err !== null) {
    const candidate = err as { code?: unknown; message?: unknown; detail?: unknown };
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        message: typeof candidate.message === 'string' ? candidate.message : '',
        // 有 detail 就带上 —— 那才是能照着去处理的原因。
        ...(typeof candidate.detail === 'string' && candidate.detail ? { detail: candidate.detail } : null),
      };
    }
  }
  return { code: 'unknown', message: err instanceof Error ? err.message : String(err) };
};

export function useAiReply({ transport }: UseAiReplyOptions): UseAiReplyResult {
  const [status, setStatus] = useState<AiReplyStatus>('idle');
  const [messages, setMessages] = useState<AiReplyMessage[]>([]);
  const [error, setError] = useState<AiReplyError | undefined>(undefined);

  /** 上一轮的问题 —— 「重新生成」要拿它重发。 */
  const lastQuestionRef = useRef<string | null>(null);
  /** 本轮是否已经收到过正文 —— 决定出错时是报错还是标记中断。 */
  const receivedContentRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  /**
   * 本轮的标识。
   *
   * 中止只是「通知后端别再推了」，在途的请求可能还会回来几帧 —— 用它把
   * 过期的一轮挡在状态更新之外。
   */
  const runIdRef = useRef(0);
  /** transport 每次渲染都可能是新对象，用 ref 兜住，避免重建状态机。 */
  const transportRef = useRef(transport);
  transportRef.current = transport;

  /** 往最后一条 assistant 消息上打补丁。 */
  const patchLastAssistant = useCallback((patch: Partial<AiReplyMessage>) => {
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

  /** 在最后一条 assistant 消息上追加增量。 */
  const appendToLastAssistant = useCallback((update: (prev: AiReplyMessage) => Partial<AiReplyMessage>) => {
    setMessages((prev) => {
      const next = prev.slice();
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === 'assistant') {
          next[i] = { ...next[i], ...update(next[i]) };
          break;
        }
      }
      return next;
    });
  }, []);

  const run = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;

      /*
       * 发问前的准入检查 —— 「发不出去」的情况不该留下一条问句 + 一条空的回答。
       */
      const blocked = transportRef.current.canStart?.(trimmed);
      if (blocked) {
        setError(blocked);
        setStatus('error');
        return;
      }

      // 上一轮还在跑就先中止（与既有实现一致）。
      abortControllerRef.current?.abort();

      const runId = ++runIdRef.current;
      lastQuestionRef.current = trimmed;
      receivedContentRef.current = false;

      setMessages((prev) => [...prev, { role: 'user', content: trimmed }, { role: 'assistant', content: '' }]);
      setStatus('streaming');
      setError(undefined);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      /** 过期的一轮不再改状态。 */
      const isCurrent = (): boolean => runIdRef.current === runId;

      try {
        await transportRef.current.run({
          question: trimmed,
          signal: controller.signal,
          onDelta: (delta) => {
            if (!isCurrent()) return;
            if (delta.kind === 'thinking') {
              appendToLastAssistant((prev) => ({
                thinking: (prev.thinking ?? '') + delta.text,
                thinkingActive: true,
              }));
              return;
            }
            /*
             * 工具执行状态 —— 正文与工具执行会交替：模型先说一句「我去查一下」，
             * 再调工具，工具跑完才继续说正文。这段时间靠这个标记显示加载态；
             * 工具以 error/canceled 结束时，界面据此提示「检索失败」。
             */
            if (delta.kind === 'tool') {
              appendToLastAssistant(() => ({
                toolStatus: delta.status,
                ...(delta.name ? { toolName: delta.name } : null),
              }));
              return;
            }
            // 正文一开始，思考就告一段落 —— 两段内容不会同时增长。
            if (delta.text) receivedContentRef.current = true;
            appendToLastAssistant((prev) => ({
              content: prev.content + delta.text,
              ...(delta.text ? { thinkingActive: false, toolStatus: undefined } : null),
            }));
          },
        });
        if (!isCurrent()) return;
        patchLastAssistant({ thinkingActive: false, toolStatus: undefined });
        setStatus('done');
      } catch (err) {
        if (!isCurrent()) return;
        if (isAbortError(err) || controller.signal.aborted) {
          setStatus('aborted');
          return;
        }
        patchLastAssistant({ thinkingActive: false, toolStatus: undefined });
        if (receivedContentRef.current) {
          // 已经给出半截答案 —— 标记中断而不是报错。
          patchLastAssistant({ interrupted: true });
          setStatus('done');
          return;
        }
        setError(toReplyError(err));
        setStatus('error');
      }
    },
    [appendToLastAssistant, patchLastAssistant]
  );

  const send = useCallback(
    async (question: string) => {
      await run(question);
    },
    [run]
  );

  const abort = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  /**
   * 重新生成：先把消息截到最后一条 user 之前（删掉上一轮），再重发那个问题 ——
   * 视觉上是「替换」不是「追加」。
   */
  const regenerate = useCallback(async () => {
    const question = lastQuestionRef.current;
    if (!question) return;
    setMessages((prev) => {
      const lastUser = prev.map((m) => m.role).lastIndexOf('user');
      return lastUser === -1 ? [] : prev.slice(0, lastUser);
    });
    await run(question);
  }, [run]);

  const reset = useCallback(() => {
    abortControllerRef.current?.abort();
    // 作废在途的一轮 —— 它回来时不该把「新会话」的状态改成 done。
    runIdRef.current += 1;
    lastQuestionRef.current = null;
    receivedContentRef.current = false;
    setMessages([]);
    setStatus('idle');
    setError(undefined);
    transportRef.current.reset?.();
  }, []);

  /**
   * 替换整个消息列表 —— 恢复后端持久化的历史。
   *
   * 只换列表，不改状态：调用方（恢复历史后）自己决定状态是什么。
   */
  const replaceMessages = useCallback((next: AiReplyMessage[]) => {
    setMessages(next);
    setError(undefined);
  }, []);

  // 卸载时中止进行中的请求（fetch 流要靠 AbortController 收尾）。
  useEffect(() => {
    return () => abortControllerRef.current?.abort();
  }, []);

  return { status, messages, error, send, abort, regenerate, reset, replaceMessages };
}

export default useAiReply;
