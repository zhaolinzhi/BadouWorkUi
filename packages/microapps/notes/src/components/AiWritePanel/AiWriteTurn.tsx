/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」消息流里的一条消息。
 *
 * 渲染结构与主应用会话消息流、问知识库共用共享层：
 *
 * - 正文 → `AiMessageText`（用户消息走纯文本气泡，助手消息走 Markdown）；
 * - 思考过程 → `AiThinkingBlock`（折叠面板 + 计时）；
 * - 结果操作 → `AiMessageText` 的 `footer` 插槽（复制 / 重新生成 / 替换选中 / 插入下方）。
 *
 * 打字机用共享层的 `useTypewriter` —— 与问知识库同一份实现。
 */

import { AiMessageText, AiThinkingBlock, AppIcon, useTypewriter } from '@aionui/ui';
import { Button, Spin } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';

import type { NoteSelection } from '../VditorEditor';
import type { NotesAiListMessage } from './notesAiMessages';
import styles from './AiWriteTurn.module.css';

export type AiWriteTurnProps = {
  /** 适配后的会话消息。 */
  message: NotesAiListMessage;
  /** 复制正文。 */
  onCopy: (text: string) => void;
  /** 重新生成这一轮。 */
  onRegenerate: () => void;
  /** 用正文替换选中的内容。 */
  onReplace: (selection: NoteSelection, text: string) => void;
  /** 把正文插到选区下面。 */
  onInsertAfter: (selection: NoteSelection | null, text: string) => void;
  /** 是否允许重新生成（只有最后一条 AI 回复可以）。 */
  canRegenerate: boolean;
};

const AiWriteTurn: React.FC<AiWriteTurnProps> = ({
  message,
  onCopy,
  onRegenerate,
  onReplace,
  onInsertAfter,
  canRegenerate,
}) => {
  const { t } = useTranslation();
  const isUser = message.role === 'user';

  /* 打字机只在助手正文上工作 —— 用户消息是一次性出现的。 */
  const visible = useTypewriter(message.rawContent, !isUser && message.streaming);

  const textMessage = {
    id: message.id,
    position: message.position,
    content: { content: visible },
  };

  if (isUser) {
    return (
      <article className={styles.turn} data-testid={`notes-ai-turn-${message.index}`}>
        <div className={styles.userBubble} data-testid='notes-ai-user'>
          <AiMessageText message={textMessage} />
        </div>
      </article>
    );
  }

  const selection = message.selection;

  return (
    <article className={styles.turn} data-testid={`notes-ai-turn-${message.index}`}>
      <div className={styles.identity}>
        <AppIcon name='assistant-brand' size={20} className={styles.identityBrand} />
        <span>{t('settings.notesAiWriteAgent', { defaultValue: 'BadouWork 管家' })}</span>
      </div>

      {message.loading ? (
        <div className={styles.thinking} data-testid='notes-ai-thinking'>
          <Spin size={12} />
          {t('settings.notesAiWriteThinking', { defaultValue: '正在生成回答…' })}
        </div>
      ) : null}

      <div className={styles.bubble} data-testid='notes-ai-reply'>
        {message.thinking ? (
          <AiThinkingBlock
            text={message.thinking}
            active={Boolean(message.thinkingActive)}
            activeLabel={t('settings.notesAiWriteThinking', { defaultValue: '正在生成回答…' })}
            doneLabel={t('settings.notesAiWriteThinking', { defaultValue: '正在生成回答…' })}
          />
        ) : null}

        {/*
         * 正文 + 结果操作 —— 操作走 `AiMessageText` 的 footer 插槽，
         * 共享层不认这些语义，由这里渲染。
         */}
        <AiMessageText
          message={textMessage}
          contentClassName={styles.bubbleContent}
          footer={
            /*
             * 结果操作 —— 只在正文出来、且这一轮已经生成完之后出现
             * （生成中按「重新生成」没有意义）。
             * 「替换选中内容」在没有引用选区时不可用 —— 无从替换。
             */
            !message.streaming && visible ? (
              <div
                className={styles.actions}
                role='group'
                aria-label={t('settings.notesAiWriteResultActions', { defaultValue: 'Result actions' })}
                data-testid='notes-ai-actions'
              >
                <Button
                  type='text'
                  className={styles.action}
                  onClick={() => onCopy(visible)}
                  aria-label={t('common.copy', { defaultValue: 'Copy' })}
                  title={t('common.copy', { defaultValue: 'Copy' })}
                  data-testid='notes-ai-action-copy'
                >
                  <AppIcon name='copy' size={16} />
                </Button>

                {canRegenerate ? (
                  <Button
                    type='text'
                    className={styles.action}
                    onClick={onRegenerate}
                    aria-label={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
                    title={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
                    data-testid='notes-ai-action-regenerate'
                  >
                    <AppIcon name='refresh' size={16} />
                  </Button>
                ) : null}

                <Button
                  type='text'
                  className={styles.action}
                  disabled={!selection?.range}
                  onClick={() => selection && onReplace(selection, visible)}
                  aria-label={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
                  title={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
                  data-testid='notes-ai-action-replace'
                >
                  <AppIcon name='text-replace' size={16} />
                </Button>

                <Button
                  type='text'
                  className={styles.action}
                  onClick={() => onInsertAfter(selection, visible)}
                  aria-label={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
                  title={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
                  data-testid='notes-ai-action-insert'
                >
                  <AppIcon name='insert-below' size={16} />
                </Button>
              </div>
            ) : null
          }
        />

        {message.interrupted ? (
          <div className={styles.interrupted} data-testid='notes-ai-interrupted'>
            {t('settings.notesAiWriteInterrupted', { defaultValue: '连接中断' })}
          </div>
        ) : null}
      </div>
    </article>
  );
};

/*
 * memo —— 依赖「消息对象身份稳定」：适配层（notesAiMessages）对历史消息做
 * WeakMap 缓存，未变的消息每次拿到同一份适配 props；流式帧只有最后一条换新
 * 对象。于是历史 turn 的 props 浅比较不变 → 跳过重渲染，打字机逐字刷新不会
 * 拖着整条消息流一起跑。
 */
export default React.memo(AiWriteTurn);
