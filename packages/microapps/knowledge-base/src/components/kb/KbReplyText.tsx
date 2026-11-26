/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 回答正文 —— 带打字机效果。
 *
 * SSE 推的是一段一段的增量，直接渲染会「唰」地跳一大块；这里让字符一个个
 * 蹦出来。生成结束后剩余的字一次性给完（`useTypewriter` 在 `streaming`
 * 变 false 时直接返回全文）。
 *
 * 正文本身走 `MarkdownView` —— 超链接可点、`\n` 换行、GFM 语义都在里面。
 */

import MarkdownView from '../MarkdownView';
import { useTypewriter } from '../../hooks/useTypewriter';
import React from 'react';
import styles from './KbReplyText.module.css';

export type KbReplyTextProps = {
  /** 完整正文（由 SSE 增量拼接而来）。 */
  content: string;
  /** 是否还在流式生成中 —— 生成中才做打字机效果。 */
  streaming?: boolean;
};

const KbReplyText: React.FC<KbReplyTextProps> = ({ content, streaming = false }) => {
  const visible = useTypewriter(content, streaming);

  return (
    <div className={styles.replyText} data-testid='kb-ask-reply-text'>
      <MarkdownView variant='chat'>{visible}</MarkdownView>
    </div>
  );
};

export default KbReplyText;
