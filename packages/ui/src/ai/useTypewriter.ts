/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 打字机效果 —— 让回答像一个个字蹦出来。
 *
 * 后端推的是一段一段的增量（一帧可能来十几个字），直接渲染会看到「唰」地
 * 跳一大块。这里在视图层做一层缓冲：hook 持有完整文本，组件按固定速率把
 * 字符一个个放出来。
 *
 * 为什么放在视图层而不是数据层：数据层要的是「到目前为止后端推了多少」，
 * 打字机只是呈现；断流判定、重新生成都该基于完整文本。
 *
 * 纯 React hook —— 不依赖 DOM 布局、不依赖任何后端，三个 AI 模块共用。
 */

import { useEffect, useRef, useState } from 'react';

/** 每秒揭示多少个字符（约 42ms 一个字，肉眼能看出在蹦）。 */
const CHARS_PER_SECOND = 24;

/**
 * 待揭示的字越多，每秒给得越多 —— 否则一段长回答要蹦好几秒。
 *
 * 120 字以内按基准速率走；超过部分按比例加速。
 */
const PENDING_BASE = 120;

/**
 * 把文本按字符逐个揭示出来。
 *
 * @param text 完整文本（由增量拼接而来）
 * @param active 是否还在流式生成中
 * @returns 当前应该显示的那一段文本
 */
export function useTypewriter(text: string, active: boolean): string {
  const [revealed, setRevealed] = useState(() => (active ? 0 : text.length));

  /** 已揭示字符数的镜像 —— 动画循环读它，避免闭包里拿到过期的值。 */
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;

  /*
   * 最新文本放进 ref —— 动画循环只依赖 `active`，
   * 不必每来一帧就重建 rAF 循环（重建会把计时基准清零，动画会一顿一顿）。
   */
  const textRef = useRef(text);
  textRef.current = text;

  /** 还没用掉的「字符额度」—— 不足一个字符的零头攒起来，下一帧补上。 */
  const creditRef = useRef(0);

  useEffect(() => {
    // 不是流式了 —— 剩下的字一次性给完，别让用户等。
    if (!active) {
      setRevealed(text.length);
      return;
    }

    let raf = 0;
    let last = performance.now();

    const tick = (): void => {
      /*
       * 自己取时间，不用 rAF 回调的参数。
       *
       * rAF 给的时间戳与 `performance.now()` 不一定是同一个时基
       * （jsdom 里 rAF 给的是 epoch 毫秒，performance.now() 是相对毫秒），
       * 两者相减会得到一个巨大的 delta —— 整个文本一瞬间就蹦完了。
       */
      const now = performance.now();
      const delta = now - last;
      last = now;

      const full = textRef.current;
      const pending = full.length - revealedRef.current;
      if (pending > 0) {
        const rate = CHARS_PER_SECOND * Math.max(1, pending / PENDING_BASE);
        creditRef.current += (delta / 1000) * rate;
        const whole = Math.floor(creditRef.current);
        if (whole > 0) {
          creditRef.current -= whole;
          const next = Math.min(full.length, revealedRef.current + whole);
          revealedRef.current = next;
          setRevealed(next);
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  /*
   * 文本被整体替换（重新生成）时从头揭示。
   *
   * 判据是「新文本不是旧文本的延续」—— 增量追加时旧文本一定是新文本的前缀，
   * 重新生成则不是。前缀判据比「长度变短了才重置」准：重新生成的新回答
   * 可能比上一轮更长。
   */
  const prevTextRef = useRef(text);
  useEffect(() => {
    const prev = prevTextRef.current;
    prevTextRef.current = text;
    if (!active) return;
    if (!text.startsWith(prev)) {
      revealedRef.current = 0;
      creditRef.current = 0;
      setRevealed(0);
    }
  }, [text, active]);

  return active ? text.slice(0, revealed) : text;
}

export default useTypewriter;
