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

import { AiMessageText, AiThinkingBlock, AppIcon, IconButton, useTypewriter } from '@aionui/ui';
import { Spin, Tooltip } from '@arco-design/web-react';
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
                {/*
                 * 悬浮提示一律走 Arco Tooltip —— 它渲染在 portal 里，面板的滚动区
                 * 裁不掉；设计稿那个自定义浮层就是为了绕开裁剪，用 Arco 更省事。
                 * 所以这些按钮**不带原生 title**（两套提示会重复），提示文案与
                 * 无障碍名称一致。
                 */}
                <Tooltip content={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}>
                  <IconButton
                    icon={<AppIcon name='copy' size={16} />}
                    label={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}
                    onClick={() => onCopy(visible)}
                    data-testid='notes-ai-action-copy'
                  />
                </Tooltip>

                {canRegenerate ? (
                  <Tooltip content={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}>
                    <IconButton
                      icon={<AppIcon name='refresh' size={16} />}
                      label={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
                      onClick={onRegenerate}
                      data-testid='notes-ai-action-regenerate'
                    />
                  </Tooltip>
                ) : null}

                {/*
                 * 「替换选中内容」没有引用选区时禁用 —— 禁用按钮也要能出提示：
                 * 共享层 IconButton 打了 Arco 内部约定的 __BYTE_BUTTON 标记，
                 * Arco 会给禁用态套一层 span，浮层照样弹得出来。文案换成
                 * 「没有可替换的选区」解释为什么不能替换。
                 */}
                <Tooltip
                  content={
                    selection?.range
                      ? t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })
                      : t('settings.notesAiWriteReplaceUnavailable', { defaultValue: 'No selection to replace' })
                  }
                >
                  <IconButton
                    icon={<AppIcon name='text-replace' size={16} />}
                    label={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
                    disabled={!selection?.range}
                    onClick={() => selection && onReplace(selection, visible)}
                    data-testid='notes-ai-action-replace'
                  />
                </Tooltip>

                <Tooltip content={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}>
                  <IconButton
                    icon={<AppIcon name='insert-below' size={16} />}
                    label={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
                    onClick={() => onInsertAfter(selection, visible)}
                    data-testid='notes-ai-action-insert'
                  />
                </Tooltip>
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
