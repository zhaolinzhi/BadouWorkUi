/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」面板 —— 笔记编辑区右侧的写作辅助面板。
 *
 * 结构对齐设计稿 BadouWork-Desktop-Handoff 的 `.notes-ai-panel`：
 * 头部（品牌标识 + 标题 + 收起）→ 描述 → 三个能力 tab → 滚动区
 * （引用区 / 指令卡 / 结果区）→ 底部输入区。
 *
 * **当前是静态骨架**：AI 还没接后端 —— 能力 tab、模型选择器、四个结果操作、
 * 发送键全都禁用（禁用是如实反映「还没有这个交互」，不是摆设）。
 * 等真实 AI 接进来时，要改的是「结果区内容 + 四个操作的回调」这两处，布局不用动。
 *
 * 文案一律走 `t('settings.*')`；`defaultValue` 用英文，与同微应用其余组件一致
 * （独立运行模式接管不到 shell 的 i18n 单例时，兜底也是英文，不会中英混排）。
 */
import { AppIcon, IconButton, cx } from '@aionui/ui';
import { Button, Input } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './AiWritePanel.module.css';

export type AiWritePanelProps = {
  /** 点「收起」时回调，由页面关掉面板。 */
  onClose: () => void;
};

/** 三个写作能力 —— 顺序与设计稿一致。 */
const TABS = [
  { key: 'notesAiWriteTabPolish', label: 'Polish' },
  { key: 'notesAiWriteTabExpand', label: 'Expand' },
  { key: 'notesAiWriteTabSummarize', label: 'Summarize' },
] as const;

const AiWritePanel: React.FC<AiWritePanelProps> = ({ onClose }) => {
  const { t } = useTranslation();
  const title = t('settings.notesAiWrite', { defaultValue: 'AI Write' });
  const collapse = t('settings.notesAiWriteCollapse', { defaultValue: 'Collapse' });

  return (
    <aside className={styles.panel} aria-label={title} data-testid='notes-ai-write-panel'>
      <header className={styles.heading}>
        <AppIcon name='assistant-brand' size={20} className={styles.brand} />
        <h2 className={styles.title}>{title}</h2>
        <Button
          className={styles.collapseButton}
          onClick={onClose}
          aria-label={collapse}
          data-testid='notes-ai-write-collapse'
        >
          <AppIcon name='right' size={16} />
          <span>{collapse}</span>
        </Button>
      </header>

      <p className={styles.description}>
        {t('settings.notesAiWriteDescription', { defaultValue: 'Refine your writing around the current note' })}
      </p>

      {/*
       * 能力 tab —— 还没接 AI，全部禁用。
       * 禁用而不是「点了没反应」：读屏与键盘用户不该被引到一个不存在的交互上。
       */}
      <div
        className={styles.tabs}
        role='tablist'
        aria-label={t('settings.notesAiWriteCapabilities', { defaultValue: 'Writing capabilities' })}
      >
        {TABS.map((tab, index) => (
          <Button
            key={tab.key}
            role='tab'
            aria-selected={index === 0}
            disabled
            className={cx(styles.tab, index === 0 && styles.tabActive)}
          >
            {t(`settings.${tab.key}`, { defaultValue: tab.label })}
          </Button>
        ))}
      </div>

      <div className={styles.scroll}>
        <p className={styles.label}>{t('settings.notesAiWriteQuotedLabel', { defaultValue: 'Quoted selection' })}</p>
        <blockquote className={cx(styles.card, styles.quote)}>
          {t('settings.notesAiWriteQuotedEmpty', {
            defaultValue: 'Select text in the note and it will be quoted here',
          })}
        </blockquote>
        <p className={styles.card}>
          {t('settings.notesAiWriteInstruction', {
            defaultValue:
              'Improve the wording while keeping the original meaning, making it more concise and professional.',
          })}
        </p>

        <div className={styles.result}>
          <h3 className={styles.resultHeading}>
            <AppIcon name='assistant-brand' size={16} />
            <span>{t('settings.notesAiWriteResultTitle', { defaultValue: 'Polish result' })}</span>
          </h3>
          <p className={styles.resultText}>
            {t('settings.notesAiWriteResultEmpty', { defaultValue: 'The generated result will show up here' })}
          </p>
          <div
            className={styles.resultActions}
            role='group'
            aria-label={t('settings.notesAiWriteResultActions', { defaultValue: 'Result actions' })}
          >
            <IconButton
              disabled
              icon={<AppIcon name='copy' size={16} />}
              label={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}
              title={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}
            />
            <IconButton
              disabled
              icon={<AppIcon name='refresh' size={16} />}
              label={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
              title={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
            />
            <IconButton
              disabled
              icon={<AppIcon name='text-replace' size={16} />}
              label={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
              title={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
            />
            <IconButton
              disabled
              icon={<AppIcon name='insert-below' size={16} />}
              label={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
              title={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
            />
          </div>
        </div>
      </div>

      <div className={styles.composer}>
        <Input.TextArea
          className={styles.composerInput}
          autoSize={{ minRows: 1, maxRows: 3 }}
          placeholder={t('settings.notesAiWritePromptPlaceholder', {
            defaultValue: 'Keep describing how you want it changed…',
          })}
          aria-label={t('settings.notesAiWritePromptLabel', { defaultValue: 'AI writing instructions' })}
        />
        <div className={styles.composerToolbar}>
          <Button type='text' disabled className={styles.modelButton}>
            <AppIcon name='model-selector' size={16} />
            <span>{t('settings.notesAiWriteDefaultModel', { defaultValue: 'Default model' })}</span>
            <AppIcon name='chevron-down' size={16} />
          </Button>
          <Button
            type='primary'
            shape='circle'
            disabled
            className={styles.sendButton}
            icon={<AppIcon name='arrow-up' size={16} strokeWidth={4} />}
            aria-label={t('settings.notesAiWriteSend', { defaultValue: 'Send' })}
          />
        </div>
      </div>
    </aside>
  );
};

export default AiWritePanel;
