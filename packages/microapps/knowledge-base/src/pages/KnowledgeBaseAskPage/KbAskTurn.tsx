/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」消息流里的一条消息 —— 一轮问答。
 *
 * 渲染结构与主应用会话消息流共用共享层的组件：
 *
 * - 正文 → `AiMessageText`（用户消息走纯文本气泡，助手消息走 Markdown）；
 * - 思考过程 → `AiThinkingBlock`（折叠面板 + 计时）。
 *
 * 两处 KB 特有的处理：
 *
 * 1. **思考与正文同属一条消息** —— desktop 的思考是独立的消息类型，
 *    KB 不是。所以这里在同一个渲染器里把思考块与正文一起输出。
 * 2. **打字机** —— `AiMessageText` 不做打字机（desktop 那边正文是直接吐的），
 *    KB 的回答是「逐字冒出来」的观感，所以正文先过一遍共享层的
 *    `useTypewriter` 再交给 `AiMessageText`。
 */

import { AiMessageText, AiThinkingBlock, useTypewriter, AppIcon } from '@aionui/ui';
import { Spin } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';

import type { KbAskListMessage } from './kbAskMessages';
import styles from './index.module.css';

export type KbAskTurnProps = {
  /** 适配后的会话消息。 */
  message: KbAskListMessage;
};

const KbAskTurn: React.FC<KbAskTurnProps> = ({ message }) => {
  const { t } = useTranslation();
  const isUser = message.role === 'user';

  /*
   * 打字机只在助手正文上工作 —— 用户消息是一次性出现的，
   * 助手正文在流式生成中逐字冒出来。
   */
  const visible = useTypewriter(message.rawContent, !isUser && message.streaming);

  const textMessage = {
    id: message.id,
    position: message.position,
    content: { content: visible },
  };

  if (isUser) {
    return (
      <article className={styles.turn} data-testid={`kb-ask-turn-${message.index}`}>
        <div className={styles.userBubble} data-testid='kb-ask-user'>
          <AiMessageText message={textMessage} />
        </div>
      </article>
    );
  }

  return (
    <article className={styles.turn} data-testid={`kb-ask-turn-${message.index}`}>
      <div className={styles.reply}>
        <div className={styles.identity}>
          {/* 设计稿的「BadouWork管家」品牌标识（3 块 SVG 已合成一个定制图标）。 */}
          <AppIcon name='assistant-brand' size={20} className={styles.identityBrand} />
          <span>{t('settings.knowledgeBaseAskAgent', { defaultValue: 'BadouWork管家' })}</span>
        </div>

        {/*
         * loading：正在流式但还没收到任何正文、也没有思考内容时，
         * 显示「正在生成回答…」（对齐设计稿 generating 视图）。
         */}
        {message.loading ? (
          <div className={styles.thinking} data-testid='kb-ask-thinking'>
            <Spin size={12} />
            {t('settings.knowledgeBaseAskThinking', { defaultValue: '正在生成回答…' })}
          </div>
        ) : null}

        {/*
         * 工具执行中 —— 模型说「我去查一下」之后会去调知识库检索工具，
         * 这段时间既没有新正文也没有思考。没有这个提示，界面看起来就是卡住了。
         */}
        {message.toolActive ? (
          <div className={styles.thinking} data-testid='kb-ask-tool-active'>
            <Spin size={12} />
            {t('settings.knowledgeBaseAskRetrieving', { defaultValue: '正在检索知识库…' })}
          </div>
        ) : null}

        {/*
         * 检索失败 —— 工具以 error / canceled 告终。检索服务不可用时
         * 模型会一直空转，这里明确告诉用户「没查到」，而不是干等。
         */}
        {message.toolFailed ? (
          <div className={styles.thinking} data-testid='kb-ask-tool-failed'>
            {t('settings.knowledgeBaseAskRetrievingFailed', { defaultValue: '知识库检索失败，请稍后重试' })}
          </div>
        ) : null}

        <div className={styles.bubble} data-testid='kb-ask-reply'>
          {/*
           * 思考折叠面板 —— 共享层的 AiThinkingBlock（与主应用会话消息流同一份实现）。
           */}
          {message.thinking ? (
            <AiThinkingBlock
              text={message.thinking}
              active={Boolean(message.thinkingActive)}
              activeLabel={t('settings.knowledgeBaseAskThinkingLabel', { defaultValue: '思考中' })}
              doneLabel={t('settings.knowledgeBaseAskThinkingDone', { defaultValue: '思考完成' })}
            />
          ) : null}

          {/* 正文 —— Markdown + 打字机。 */}
          <AiMessageText message={textMessage} contentClassName={styles.bubbleContent} />

          {/*
           * 断流提示 —— `AiMessageText` 不处理 `interrupted`（那是消息流的语义），
           * KB 在自己的渲染器里补上。
           */}
          {message.interrupted ? (
            <div className={styles.interrupted} data-testid='kb-ask-interrupted'>
              {t('settings.knowledgeBaseAskInterrupted', { defaultValue: '连接中断' })}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
};

export default KbAskTurn;
