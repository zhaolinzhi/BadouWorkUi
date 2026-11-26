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
import KnowledgeBaseSearchTypeSelect, { type KbSearchType } from '../../components/kb/KnowledgeBaseSearchTypeSelect';
import KbThinkingPanel from '../../components/kb/KbThinkingPanel';
import KnowledgeBaseAvatar from '../../components/KnowledgeBaseAvatar';
import KbReplyText from '../../components/kb/KbReplyText';
import { FILE_FOLDER_ICON } from '../../components/kb/DocumentFileIcon';
import { useKnowledgeBaseDocuments } from '../../hooks/useKnowledgeBaseDocuments';
import { useKbChat } from '../../hooks/useKbChat';
import { useAutoScrollToBottom } from '../../hooks/useAutoScrollToBottom';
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
  const { token } = useAppRuntime();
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
   * 列表从 AIPaaS 拉（`useKbModelOptions`），默认选中第一项。
   * 选中的模型 id 会随提问一起发出去（`useKbChat` 的 `modelCode`）。
   */
  const { options: modelOptions, loading: modelLoading, error: modelError } = useKbModelOptions();
  const [modelId, setModelId] = useState('');

  /*
   * 检索方式 —— 设计稿 composer 工具条上的「授权模式」位置，语义改成检索方式。
   *
   * 对应请求参数 `searchType`：1 语义检索 / 2 全文检索 / 3 混合检索。
   * 默认语义检索（后端的默认值）。
   */
  const [searchType, setSearchType] = useState<KbSearchType>('1');

  // 列表到位后默认选第一项 —— 接口没给「默认模型」标记，用第一项兜底。
  useEffect(() => {
    if (modelId || modelOptions.length === 0) return;
    setModelId(modelOptions[0].id);
  }, [modelId, modelOptions]);

  const { status, messages, send, regenerate, abort, reset, lastError } = useKbChat({
    kbId: knowledgeBaseId,
    token,
    modelCode: modelId,
    searchType,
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
                    <div className={styles.userBubble} data-testid='kb-ask-user'>
                      {message.content}
                    </div>
                  ) : (
                    <div className={styles.reply}>
                      <div className={styles.identity}>
                        {/* 设计稿的「BadouWork管家」品牌标识（3 块 SVG 已合成一个定制图标）。 */}
                        <AppIcon name='assistant-brand' size={20} className={styles.identityBrand} />
                        <span>{t('settings.knowledgeBaseAskAgent', { defaultValue: 'BadouWork管家' })}</span>
                      </div>
                      {/*
                       * 思考过程：SSE 的 thinking 事件增量拼到 message.thinking。
                       * 生成中自动展开，完成后折叠（KbThinkingPanel 内部处理）。
                       */}
                      {message.thinking ? (
                        <KbThinkingPanel text={message.thinking} active={Boolean(message.thinkingActive)} />
                      ) : null}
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
                       * 正文：打字机逐字显示（生成中），走 MarkdownView 渲染
                       * 超链接 / 换行 / GFM。
                       */}
                      {message.content ? (
                        <KbReplyText
                          content={message.content}
                          streaming={isStreaming && index === messages.length - 1}
                        />
                      ) : null}
                      {/*
                       * 断流：已经收到过正文但连接提前断了 —— 补一句提示，
                       * 用户才知道回答没写完（文案走 i18n）。
                       */}
                      {message.interrupted ? (
                        <div className={styles.interrupted} data-testid='kb-ask-interrupted'>
                          {t('settings.knowledgeBaseAskInterrupted', { defaultValue: '连接中断' })}
                        </div>
                      ) : null}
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
                value={modelId}
                onChange={setModelId}
                loading={modelLoading}
                error={modelError}
              />
              <KnowledgeBaseSearchTypeSelect value={searchType} onChange={setSearchType} />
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
                  disabled={!question.trim()}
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
