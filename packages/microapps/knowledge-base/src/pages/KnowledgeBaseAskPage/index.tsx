/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「问知识库」页面 —— 设计稿 `kb-ask` / `kb-answer` 视图。
 *
 * 结构：左栏（返回 / 封面 + 库名 / 资料列表）→ 右栏（标题栏 + 问答流 + 输入框）。
 *
 * 左栏的资料列表复用 `KnowledgeBaseDocumentList` 的 `ask` 变体 —— 与知识库
 * 详情页的文档列表是同一个组件，不重复维护。
 *
 * 本次不做：文档启用 / 停用（后端无接口）、参考来源卡片（SSE 只推 content）、
 * 输入框的模型选择 / 授权模式（复用 shell 的 SendBox 是另一件事）。
 */

import type { KnowledgeBaseRuntime } from '../KnowledgeBaseRoutes';
import KnowledgeBaseDocumentList from '../../components/KnowledgeBaseDocumentList';
import KnowledgeBaseModelSelect from '../../components/kb/KnowledgeBaseModelSelect';
import KnowledgeBaseAvatar from '../../components/KnowledgeBaseAvatar';
import { FILE_FOLDER_ICON } from '../../components/kb/DocumentFileIcon';
import { useKnowledgeBaseDocuments } from '../../hooks/useKnowledgeBaseDocuments';
import { useKbConversation } from '../../hooks/useKbConversation';
import { useKbAssistant } from '../../hooks/useKbAssistant';
import { useAutoScrollToBottom, AiMessageBubble } from '@aionui/ui';
import { useKbModelOptions } from '../../hooks/useKbModelOptions';
import { interpolateI18n } from '../../utils/knowledgeBaseUtils';
import { useAppRuntime } from '../../AppContext';
import { AppIcon } from '@aionui/ui';
import { ArrowUp } from '@icon-park/react';
import { Button, Input, Spin, Tooltip } from '@arco-design/web-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import styles from './index.module.css';

export type KnowledgeBaseAskPageProps = {
  /** 页面级共享状态与回调，由路由层从 Context 取。 */
  runtime: KnowledgeBaseRuntime;
};

const KnowledgeBaseAskPage: React.FC<KnowledgeBaseAskPageProps> = ({ runtime }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { locale } = useAppRuntime();
  const { knowledgeBaseId = '' } = useParams<{ knowledgeBaseId: string }>();
  const [question, setQuestion] = useState('');
  const [searching, setSearching] = useState(false);

  const {
    documents,
    total,
    loading,
    error,
    keyword,
    activeKeyword,
    setKeyword,
    loadMore,
    hasMore,
    reload,
    sortOrder,
    toggleSortOrder,
  } = useKnowledgeBaseDocuments(knowledgeBaseId);

  /*
   * 模型选择 —— 设计稿 composer 工具条上的「默认模型 ∨」。
   *
   * 列表读的是主应用的 provider 列表（`useKbModelOptions`），与 AI 会话页
   * 同一份数据源、同一份过滤规则，默认选中第一项。
   */
  const { options: modelOptions, loading: modelLoading, error: modelError } = useKbModelOptions();
  /** 选中项的唯一键（`providerId::model`）—— 模型下拉用它当选中值。 */
  const [selectedModelKey, setSelectedModelKey] = useState('');
  /** 选中项 —— 建会话时作为 `model` 传。 */
  const [selectedModel, setSelectedModel] = useState<{ id: string; use_model: string } | null>(null);

  // 列表到位后默认选第一项 —— 接口没给「默认模型」标记，用第一项兜底。
  useEffect(() => {
    if (selectedModelKey || modelOptions.length === 0) return;
    const first = modelOptions[0];
    setSelectedModelKey(first.id);
    setSelectedModel({ id: first.providerId, use_model: first.useModel });
  }, [modelOptions, selectedModelKey]);

  /*
   * 助手 —— 问知识库要跑在 aionrs 运行时上（只有它能挂 MCP）。
   *
   * 助手缺失时页面给出提示并禁用发送 —— 没有助手就建不出会话。
   */
  const { assistantId, error: assistantError } = useKbAssistant();

  /*
   * 问答会话 —— 与主应用 AI 会话同一套后端接口。
   *
   * 检索靠建会话时内联的 knowledge-server MCP 快照（`useKbConversation` 内部处理），
   * 每轮发消息时附上 `buildKbTailHint` 的提示告诉模型检索哪个库。
   */
  const { status, messages, send, regenerate, abort, reset, lastError } = useKbConversation({
    kbId: knowledgeBaseId,
    assistantId: assistantId ?? '',
    model: selectedModel ?? undefined,
    locale,
  });

  const knowledgeBase = useMemo(
    () => [...runtime.personalItems, ...runtime.sharedItems].find((item) => item.id === knowledgeBaseId) ?? null,
    [runtime.personalItems, runtime.sharedItems, knowledgeBaseId]
  );

  const scopeText = knowledgeBase?.isShared
    ? `${t('settings.knowledgeBaseTabShared', { defaultValue: '共享知识库' })} · ${t(
        'settings.knowledgeBaseTeamShared',
        { defaultValue: '团队共享' }
      )}`
    : `${t('settings.knowledgeBaseTabPersonal', { defaultValue: '个人知识库' })} · ${t(
        'settings.knowledgeBasePrivateOnly',
        { defaultValue: '仅自己可见' }
      )}`;

  /*
   * 副标题里的文档数用服务端的 `total`(全库条数),不是当前页已加载的
   * `documents.length` —— 后者分页时会偏小。
   */
  const subtitle = interpolateI18n(
    t('settings.knowledgeBaseAskSubtitle', {
      name: knowledgeBase?.name ?? '',
      count: total,
      defaultValue: '基于 {{name}} · {{count}} 份文档',
    }),
    { name: knowledgeBase?.name ?? '', count: total }
  );

  const isStreaming = status === 'streaming';
  const hasMessages = messages.length > 0;

  /*
   * 自动滚动 —— 贴着底部时跟着新内容走。
   *
   * 依赖 `messages`：每来一段增量、每多蹦一个字都会重新渲染，
   * 布局阶段就会把滚动位置压到底部。
   */
  const scrollRef = useRef<HTMLDivElement>(null);
  const handleScroll = useAutoScrollToBottom(scrollRef, [messages]);

  const handleSend = () => {
    const trimmed = question.trim();
    if (!trimmed || isStreaming) return;
    void send(trimmed);
    setQuestion('');
  };

  /** 「新会话」—— 清空对话并换新的 threadId。 */
  const handleNewSession = () => {
    reset();
  };

  /** 「收起问答」—— 回到该知识库的文档详情页。 */
  const handleCollapse = () => {
    navigate(`/kb/${encodeURIComponent(knowledgeBaseId)}`);
  };

  return (
    <div className={styles.page} data-testid='kb-ask'>
      <aside className={styles.panel}>
        <Button type='text' className={styles.back} onClick={() => navigate('/')} data-testid='kb-ask-back'>
          <AppIcon name='arrow-left' size={16} />
          {t('settings.knowledgeBaseDetailBack', { defaultValue: '知识库' })}
        </Button>

        <div className={styles.heading}>
          {knowledgeBase ? (
            <KnowledgeBaseAvatar
              knowledgeBase={knowledgeBase}
              size={64}
              radius={16}
              iconScale={0.32}
              fallback={<img src={FILE_FOLDER_ICON} alt='' width={40} height={40} />}
            />
          ) : null}
          <div className={styles.headingText}>
            <h1 className={styles.headingTitle} data-testid='kb-ask-title'>
              {knowledgeBase?.name ?? ''}
            </h1>
            <p className={styles.headingSubtitle} data-testid='kb-ask-subtitle'>
              {scopeText}
            </p>
          </div>
        </div>

        <KnowledgeBaseDocumentList
          variant='ask'
          documents={documents}
          total={total}
          loading={loading}
          error={error}
          keyword={keyword}
          activeKeyword={activeKeyword}
          onKeywordChange={setKeyword}
          searching={searching}
          onSearchingChange={setSearching}
          sortOrder={sortOrder}
          onToggleSort={toggleSortOrder}
          hasMore={hasMore}
          onLoadMore={() => void loadMore()}
          onRetry={reload}
          emptyTitle={t('settings.knowledgeBaseAskEmptyTitle', { defaultValue: '这个知识库还没有资料' })}
          emptyDescription={t('settings.knowledgeBaseAskEmptyBody', {
            defaultValue: '上传文档后，就能在这里提问了。',
          })}
        />
      </aside>

      <section className={styles.main}>
        <header className={styles.header}>
          {hasMessages ? (
            <div className={styles.headerHeading} data-testid='kb-ask-heading'>
              <h2 className={styles.headerTitle}>
                {t('settings.knowledgeBaseAskTitle', { defaultValue: '问知识库' })}
              </h2>
              <p className={styles.headerSubtitle}>{subtitle}</p>
            </div>
          ) : (
            <span className={styles.headerSpacer} />
          )}
          <Button
            type='secondary'
            className={`${styles.headerButton} ${styles.newSessionButton}`}
            onClick={handleNewSession}
            data-testid='kb-ask-new-session'
          >
            <AppIcon name='new-chat' size={14} />
            {t('settings.knowledgeBaseAskNewSession', { defaultValue: '新会话' })}
          </Button>
          <Button
            type='secondary'
            className={styles.headerButton}
            onClick={handleCollapse}
            data-testid='kb-ask-collapse'
          >
            <AppIcon name='arrow-left' size={14} />
            {t('settings.knowledgeBaseAskCollapse', { defaultValue: '收起问答' })}
          </Button>
        </header>

        <div className={styles.body}>
          {/*
           * 滚动容器 —— 贴着底部时自动跟随新内容（打字机逐字冒出来时也跟着滚），
           * 用户往上翻看历史时不打扰。
           */}
          <div className={styles.scroll} data-testid='kb-ask-scroll' ref={scrollRef} onScroll={handleScroll}>
            {hasMessages ? (
              messages.map((message, index) => (
                <article key={index} className={styles.turn} data-testid={`kb-ask-turn-${index}`}>
                  {message.role === 'user' ? (
                    <AiMessageBubble
                      role='user'
                      content={message.content}
                      className={styles.userBubble}
                      thinkingActiveLabel={t('settings.knowledgeBaseAskThinkingLabel', { defaultValue: '思考中' })}
                      thinkingDoneLabel={t('settings.knowledgeBaseAskThinkingDone', { defaultValue: '思考完成' })}
                    />
                  ) : (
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
                      {isStreaming && index === messages.length - 1 && !message.content && !message.thinking ? (
                        <div className={styles.thinking} data-testid='kb-ask-thinking'>
                          <Spin size={12} />
                          {t('settings.knowledgeBaseAskThinking', { defaultValue: '正在生成回答…' })}
                        </div>
                      ) : null}
                      {/*
                       * 正文与思考过程 —— 走共享层的 AiMessageBubble
                       * （与主应用会话消息流同一份实现：思考折叠面板 + 打字机 +
                       * Markdown + 断流提示）。
                       */}
                      <AiMessageBubble
                        role='assistant'
                        content={message.content}
                        thinking={message.thinking}
                        thinkingActive={message.thinkingActive}
                        interrupted={message.interrupted}
                        streaming={isStreaming && index === messages.length - 1}
                        className={styles.bubble}
                        contentClassName={styles.bubbleContent}
                        thinkingActiveLabel={t('settings.knowledgeBaseAskThinkingLabel', { defaultValue: '思考中' })}
                        thinkingDoneLabel={t('settings.knowledgeBaseAskThinkingDone', { defaultValue: '思考完成' })}
                        interruptedLabel={t('settings.knowledgeBaseAskInterrupted', { defaultValue: '连接中断' })}
                      />
                    </div>
                  )}
                </article>
              ))
            ) : (
              <div className={styles.empty}>
                {/*
                 * 插画暂时不展示 —— 素材还没出（设计稿里标题上方有一个 88×88
                 * 的插画位）。等素材到位再补这一块，现在只留标题与副标题。
                 */}
                <h2 className={styles.emptyTitle} data-testid='kb-ask-empty-title'>
                  {t('settings.knowledgeBaseAskTitle', { defaultValue: '问知识库' })}
                </h2>
                <p className={styles.emptySubtitle}>{subtitle}</p>
              </div>
            )}

            {/*
             * 助手缺失 —— 没有 aionrs 助手就建不出会话（只有它能挂 MCP），
             * 提示用户并禁用发送。
             */}
            {assistantError ? (
              <div className={styles.error} data-testid='kb-ask-assistant-error'>
                {t('settings.knowledgeBaseAskNoAssistant', { defaultValue: '没有可用的助手，无法提问' })}
              </div>
            ) : null}

            {status === 'error' && lastError ? (
              <div className={styles.error} data-testid='kb-ask-error'>
                <Button type='secondary' size='small' onClick={() => void regenerate()} data-testid='kb-ask-retry'>
                  {t('settings.knowledgeBaseAskRetry', { defaultValue: '重新生成' })}
                </Button>
                <span className={styles.errorText}>
                  {t('settings.knowledgeBaseAskFailed', { defaultValue: '生成失败，请重试' })}
                </span>
                {/*
                 * 真实后端的错误码在 `kb-chat.json` 里有正式文案（优先命中）；
                 * 没有词条的（例如 standalone mock 的 `standalone_mock`）会回落到
                 * `lastError.message` —— 独立运行时靠它告诉用户「这是假数据」。
                 */}
                {lastError.message ? (
                  <span className={styles.errorDetail}>
                    {t(`kb-chat.error.${lastError.code}`, {
                      message: lastError.message,
                      defaultValue: lastError.message,
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}

            {status === 'aborted' ? (
              <div className={styles.stopped} data-testid='kb-ask-stopped'>
                {t('settings.knowledgeBaseAskStopped', { defaultValue: '已停止生成' })}
              </div>
            ) : null}
          </div>

          <div className={styles.composer}>
            <Input.TextArea
              className={styles.composerInput}
              data-testid='kb-ask-input'
              placeholder={t('settings.knowledgeBaseAskPlaceholder', {
                defaultValue: '继续提问，或输入 / 唤起命令…',
              })}
              value={question}
              onChange={setQuestion}
              /*
               * 标准聊天输入：直接回车发送，Shift+回车换行。
               * Arco 的 onPressEnter 不看 e.key，必须补 keyCode: 13。
               */
              onPressEnter={(event) => {
                if (event.shiftKey) return; // Shift+回车 = 换行，不拦
                event.preventDefault();
                handleSend();
              }}
            />
            <div className={styles.composerToolbar}>
              <KnowledgeBaseModelSelect
                options={modelOptions}
                value={selectedModelKey}
                onChange={(value) => {
                  const found = modelOptions.find((option) => option.id === value);
                  if (found) {
                    setSelectedModelKey(found.id);
                    setSelectedModel({ id: found.providerId, use_model: found.useModel });
                  }
                }}
                loading={modelLoading}
                error={modelError}
              />
              {isStreaming ? (
                /*
                 * 停止生成 —— 设计稿的 `.stop-button`：
                 * 36px 品牌渐变圆 + 中心 10×10 白方块，hover/active 与发送键同款。
                 */
                <Tooltip content={t('settings.knowledgeBaseAskStop', { defaultValue: '停止生成' })}>
                  <Button
                    className={styles.composerStop}
                    onClick={abort}
                    aria-label={t('settings.knowledgeBaseAskStop', { defaultValue: '停止生成' })}
                    data-testid='kb-ask-stop'
                    icon={<span className={styles.stopGlyph} aria-hidden='true' />}
                  />
                </Tooltip>
              ) : (
                <Button
                  type='primary'
                  shape='circle'
                  className={styles.composerSend}
                  disabled={!question.trim() || Boolean(assistantError)}
                  onClick={handleSend}
                  aria-label={t('settings.knowledgeBaseAskSend', { defaultValue: '发送' })}
                  data-testid='kb-ask-send'
                  icon={<AppIcon icon={ArrowUp} size={16} strokeWidth={5} />}
                />
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default KnowledgeBaseAskPage;
