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
 * 问答流与输入框走共享层（`@aionui/ui`）的组件，与主应用 AI 会话同一份实现：
 *
 * - `AiMessageList` —— 列表容器（滚动 + 按类型分发）；
 * - `AiMessageText` —— 正文（Markdown / 纯文本气泡）；
 * - `AiThinkingBlock` —— 思考折叠面板；
 * - `AiSendBox` —— 输入框外壳。
 *
 * 本次不做：文档启用 / 停用（后端无接口）、参考来源卡片（SSE 只推 content）。
 */

import type { KnowledgeBaseRuntime } from '../KnowledgeBaseRoutes';
import KnowledgeBaseDocumentList from '../../components/KnowledgeBaseDocumentList';
import KnowledgeBaseModelSelect from '../../components/kb/KnowledgeBaseModelSelect';
import KnowledgeBaseAvatar from '../../components/KnowledgeBaseAvatar';
import { FILE_FOLDER_ICON } from '../../components/kb/DocumentFileIcon';
import { useKnowledgeBaseDocuments } from '../../hooks/useKnowledgeBaseDocuments';
import { useKbConversation } from '../../hooks/useKbConversation';
import { useKbAssistant } from '../../hooks/useKbAssistant';
import { useKbModelOptions } from '../../hooks/useKbModelOptions';
import { interpolateI18n } from '../../utils/knowledgeBaseUtils';
import { useAppRuntime } from '../../AppContext';
import { AiMessageList, AiSendBox, AppIcon, findAiModelOptionByModelName } from '@aionui/ui';
import { ArrowUp } from '@icon-park/react';
import { Button } from '@arco-design/web-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import KbAskTurn from './KbAskTurn';
import { toKbAskListMessages, type KbAskListMessage } from './kbAskMessages';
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
   * 助手 —— 问知识库要跑在 aionrs 运行时上（只有它能挂 MCP）。
   *
   * 助手缺失时页面给出提示并禁用发送 —— 没有助手就建不出会话。
   */
  const { assistantId, defaultModelName, error: assistantError } = useKbAssistant();

  /*
   * 模型选择 —— 设计稿 composer 工具条上的「默认模型 ∨」。
   *
   * 列表读的是主应用的 provider 列表（`useKbModelOptions`），与 AI 会话页
   * 同一份数据源、同一份过滤规则。
   */
  const { groups: modelGroups, options: modelOptions, loading: modelLoading, error: modelError } = useKbModelOptions();
  /** 选中项的唯一键（`providerId::model`）—— 模型下拉用它当选中值。 */
  const [selectedModelKey, setSelectedModelKey] = useState('');
  /** 选中项 —— 建会话时作为 `model` 传。 */
  const [selectedModel, setSelectedModel] = useState<{ id: string; use_model: string } | null>(null);

  /*
   * 默认选中项 —— 与 AI 会话一致：**助手配置的默认模型优先**，没有才取列表第一项。
   *
   * 默认模型由主应用算好传过来（`defaultModelName`）—— 两边对同一个助手算出的
   * 默认模型必须一致，否则同一个助手在两个入口会用不同的模型起会话。
   */
  useEffect(() => {
    if (selectedModelKey || modelOptions.length === 0) return;
    const picked = findAiModelOptionByModelName(modelOptions, defaultModelName) ?? modelOptions[0];
    setSelectedModelKey(picked.id);
    setSelectedModel({ id: picked.providerId, use_model: picked.modelName });
  }, [modelOptions, defaultModelName, selectedModelKey]);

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
   * 消息适配 —— 把会话消息转成共享层列表容器认得的形状。
   *
   * KB 的「正文 + 思考过程」是同一条消息（desktop 是两条），所以只注册
   * 一个 `text` 渲染器，思考块由它一并输出。
   */
  const listMessages = useMemo(() => toKbAskListMessages(messages, isStreaming), [messages, isStreaming]);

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
           * 问答流 —— 共享层的列表容器：滚动（贴底跟随）+ 按类型分发。
           * 渲染器由本页提供（KB 只有「正文 + 思考」这一种消息）。
           */}
          <AiMessageList
            className={styles.scroll}
            messages={listMessages}
            renderers={{
              text: (message) => <KbAskTurn message={message as KbAskListMessage} />,
            }}
            emptySlot={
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
            }
          />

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

          <AiSendBox
            className={styles.composer}
            inputClassName={styles.composerInput}
            actionClassName={styles.composerAction}
            value={question}
            onChange={setQuestion}
            onSend={handleSend}
            onStop={abort}
            streaming={isStreaming}
            sendDisabled={Boolean(assistantError)}
            sendAriaLabel={t('settings.knowledgeBaseAskSend', { defaultValue: '发送' })}
            stopAriaLabel={t('settings.knowledgeBaseAskStop', { defaultValue: '停止生成' })}
            placeholder={t('settings.knowledgeBaseAskPlaceholder', {
              defaultValue: '继续提问，或输入 / 唤起命令…',
            })}
            sendIcon={<AppIcon icon={ArrowUp} size={16} strokeWidth={5} />}
            stopIcon={<span className={styles.stopGlyph} aria-hidden='true' />}
            toolbar={
              <KnowledgeBaseModelSelect
                groups={modelGroups}
                value={selectedModelKey}
                onChange={(value) => {
                  const found = modelOptions.find((option) => option.id === value);
                  if (found) {
                    setSelectedModelKey(found.id);
                    setSelectedModel({ id: found.providerId, use_model: found.modelName });
                  }
                }}
                loading={modelLoading}
                error={modelError}
              />
            }
          />
        </div>
      </section>
    </div>
  );
};

export default KnowledgeBaseAskPage;
