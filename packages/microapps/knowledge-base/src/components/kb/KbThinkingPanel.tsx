/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 问答的「思考过程」折叠面板。
 *
 * 仿 shell 主聊天的 MessageThinking：
 * - 生成中：Spin 转圈 + 「思考中 · Ns」+ 自动展开、实时计时
 * - 完成后：Brain 图标 + 「思考完成 · Ns」+ 自动折叠（可点开看全文）
 *
 * 放在知识库微应用里是因为它依赖 SSE 的 thinking 事件，shell 没有这套数据。
 */

import { AppIcon } from '@aionui/ui';
import { Spin } from '@arco-design/web-react';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './KbThinkingPanel.module.css';

export type KbThinkingPanelProps = {
  /** 思考过程文本（增量拼接的结果）。 */
  text: string;
  /** 是否还在生成思考。 */
  active: boolean;
};

const KbThinkingPanel: React.FC<KbThinkingPanelProps> = ({ text, active }) => {
  const { t } = useTranslation();
  // 生成中默认展开看过程；完成后自动折叠。
  const [expanded, setExpanded] = useState(active);
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef<number>(Date.now());
  const bodyRef = useRef<HTMLDivElement>(null);

  // active 从 true 变 false（思考结束）时，折叠。
  useEffect(() => {
    setExpanded(active);
  }, [active]);

  // 生成中每秒刷新计时。
  useEffect(() => {
    if (!active) return;
    startRef.current = Date.now();
    setElapsed(0);
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startRef.current) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [active]);

  // 生成中且展开时，跟随思考内容自动滚到底。
  useEffect(() => {
    if (active && expanded && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [text, active, expanded]);

  const summary = active
    ? `${t('settings.knowledgeBaseAskThinkingLabel', { defaultValue: '思考中' })} · ${elapsed}s`
    : `${t('settings.knowledgeBaseAskThinkingDone', { defaultValue: '思考完成' })} · ${Math.max(elapsed, 0)}s`;

  // 还没收到任何思考内容时不渲染面板（避免空折叠条）。
  if (!text && !active) return null;

  return (
    <div className={styles.container} data-testid='kb-thinking'>
      <button
        type='button'
        className={styles.header}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        data-testid='kb-thinking-toggle'
      >
        <span className={styles.headerIcon}>{active ? <Spin size={12} /> : <AppIcon name='tips' size={14} />}</span>
        <span className={styles.summary}>{summary}</span>
        <AppIcon name='right' size={12} className={`${styles.arrow} ${expanded ? styles.arrowExpanded : ''}`} />
      </button>
      <div ref={bodyRef} className={`${styles.body} ${expanded ? styles.bodyOpen : ''}`}>
        {text}
      </div>
    </div>
  );
};

export default KbThinkingPanel;
