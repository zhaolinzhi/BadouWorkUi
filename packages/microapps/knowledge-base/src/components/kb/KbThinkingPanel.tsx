/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 问答的「思考过程」折叠面板。
 *
 * 交互（展开/折叠 + 计时 + 生成中跟随滚动）来自共享层 `@aionui/ui` 的
 * `useThinkingPanel`；外观（边框、配色、间距）是知识库这一屏自己的，
 * 留在本文件的 CSS Module 里。
 *
 * 生成中：Spin 转圈 + 「思考中 · Ns」+ 自动展开、实时计时
 * 完成后：Brain 图标 + 「思考完成 · Ns」+ 自动折叠（可点开看全文）
 */

import { AppIcon, useThinkingPanel } from '@aionui/ui';
import { Button, Spin } from '@arco-design/web-react';
import React from 'react';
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
  const { expanded, toggle, elapsedSeconds, bodyRef } = useThinkingPanel({ active, content: text });

  const summary = active
    ? `${t('settings.knowledgeBaseAskThinkingLabel', { defaultValue: '思考中' })} · ${elapsedSeconds}s`
    : `${t('settings.knowledgeBaseAskThinkingDone', { defaultValue: '思考完成' })} · ${Math.max(elapsedSeconds, 0)}s`;

  // 还没收到任何思考内容时不渲染面板（避免空折叠条）。
  if (!text && !active) return null;

  return (
    <div className={styles.container} data-testid='kb-thinking'>
      <Button
        type='text'
        className={styles.header}
        onClick={toggle}
        aria-expanded={expanded}
        data-testid='kb-thinking-toggle'
      >
        <span className={styles.headerIcon}>{active ? <Spin size={12} /> : <AppIcon name='tips' size={14} />}</span>
        <span className={styles.summary}>{summary}</span>
        <AppIcon name='right' size={12} className={`${styles.arrow} ${expanded ? styles.arrowExpanded : ''}`} />
      </Button>
      <div ref={bodyRef} className={`${styles.body} ${expanded ? styles.bodyOpen : ''}`} data-testid='kb-thinking-body'>
        {text}
      </div>
    </div>
  );
};

export default KbThinkingPanel;
