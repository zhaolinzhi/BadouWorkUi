/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { KnowledgeBaseEditorViewModel, KnowledgeBaseItem, KnowledgeBaseTab } from '../types';
import KnowledgeBaseEditorPage from './KnowledgeBaseEditorPage';
import { createRouter, KnowledgeBaseRuntimeProvider, type KnowledgeBaseRuntime } from './KnowledgeBaseRoutes';
import KnowledgeBaseCreateModal from '../components/kb/KnowledgeBaseCreateModal';
import { useKnowledgeBaseCreate, useKnowledgeBaseEditor, useKnowledgeBaseList } from '../hooks';
import { useAppRuntime } from '../AppContext';
import { useManagedAgentRuntimeCatalog } from '../utils/useManagedAgents';
import { buildAssistantEditorBackends } from '../utils/assistantUtils';
import { getKnowledgeBaseEditUrl } from '../utils/api';
import { openExternalUrl } from '../utils/platform';
import { interpolateI18n, resolveIconImageSrc } from '../utils/knowledgeBaseUtils';
import { ConfirmModal } from '@aionui/ui';
import { useRouter } from '@aionui/microapp-shared';
import { Message } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { RouterProvider } from 'react-router-dom';
import styles from './KnowledgeBasePage.module.css';

const KnowledgeBasePage: React.FC = () => {
  const { t } = useTranslation();
  const [messageApi, messageContext] = Message.useMessage({ maxCount: 10 });
  // Arco 把 useMessage 的返回方法标成可选(见 useKnowledgeBaseEditor 的 MessageApi
  // 注释),运行时必定齐全。这里收窄一次,下游就不用到处写 `?.`。
  const message = messageApi as Required<typeof messageApi>;
  const { token } = useAppRuntime();
  const tokenRef = useRef<string | null>(null);
  useEffect(() => {
    tokenRef.current = token || null;
  }, [token]);

  const {
    personalItems,
    setPersonalItems,
    sharedItems,
    setSharedItems,
    personalLoading,
    personalError,
    sharedLoading,
    sharedError,
    personalLoaded,
    sharedLoaded,
    activeKnowledgeBaseId,
    setActiveKnowledgeBaseId,
    activeKnowledgeBase,
    loadKnowledgeBases,
    loadPersonalKnowledgeBases,
    loadSharedKnowledgeBases,
  } = useKnowledgeBaseList();

  const handleTabRefresh = useCallback(
    (next: KnowledgeBaseTab) => {
      const authToken = tokenRef.current;
      if (!authToken) return;
      if (next === 'personal') void loadPersonalKnowledgeBases(authToken);
      else void loadSharedKnowledgeBases(authToken);
    },
    [loadPersonalKnowledgeBases, loadSharedKnowledgeBases]
  );

  const handleRetryLoadPersonal = useCallback(() => {
    const authToken = tokenRef.current;
    if (!authToken) return;
    void loadPersonalKnowledgeBases(authToken);
  }, [loadPersonalKnowledgeBases]);

  const handleRetryLoadShared = useCallback(() => {
    const authToken = tokenRef.current;
    if (!authToken) return;
    void loadSharedKnowledgeBases(authToken);
  }, [loadSharedKnowledgeBases]);

  const editor = useKnowledgeBaseEditor({
    activeKnowledgeBase,
    setActiveKnowledgeBaseId,
    loadKnowledgeBases,
    setPersonalItems,
    setSharedItems,
    message,
  });

  const managedAgentRuntimeCatalog = useManagedAgentRuntimeCatalog();
  const builtinIconOptions = useMemo(() => {
    const builtin = [...personalItems, ...sharedItems].filter(
      (item) => item.icon && item.icon.startsWith('/api/knowledge-base/')
    );
    return builtin
      .map((item) => {
        const src = resolveIconImageSrc(item.icon);
        if (!src) return null;
        return { id: item.id, label: item.name, src };
      })
      .filter((option): option is NonNullable<typeof option> => option !== null);
  }, [personalItems, sharedItems]);

  const availableBackends = useMemo(
    () => buildAssistantEditorBackends(managedAgentRuntimeCatalog, 'en-US', editor.editAgent),
    [editor.editAgent, managedAgentRuntimeCatalog]
  );

  const editIconImage = editor.editIconPreview || resolveIconImageSrc(editor.editIcon);
  const showEditor = editor.editVisible && (editor.isCreating || activeKnowledgeBaseId !== null);

  const editorViewModel: KnowledgeBaseEditorViewModel = {
    isCreating: editor.isCreating,
    profile: {
      name: editor.editName,
      setName: editor.setEditName,
      description: editor.editDescription,
      setDescription: editor.setEditDescription,
      icon: editor.editIcon,
      setIcon: editor.setEditIcon,
      setIconPreview: editor.setEditIconPreview,
      iconImage: editIconImage,
      builtinIconOptions,
    },
    agent: {
      value: editor.editAgent,
      setValue: editor.setEditAgent,
      availableBackends,
    },
    rules: {
      content: editor.editContext,
      setContent: editor.setEditContext,
      viewMode: editor.promptViewMode,
      setViewMode: editor.setPromptViewMode,
    },
    actions: {
      save: editor.handleSave,
      requestDelete: editor.handleDeleteClick,
    },
  };

  const handleOpen = useCallback(
    async (item: KnowledgeBaseItem) => {
      try {
        await openExternalUrl(getKnowledgeBaseEditUrl(item.id));
      } catch (error) {
        console.error('Failed to open knowledge base edit page:', error);
      }
    },
    // openExternalUrl / URL 构造都是模块级稳定引用
    []
  );

  /*
   * "新建知识库"打开应用内弹窗 —— 不再跳厂商的创建页（那会在系统浏览器里
   * 开一个新窗口，用户填完还得切回来刷新）。
   */
  const [createVisible, setCreateVisible] = useState(false);

  const handleCreateSuccess = useCallback(() => {
    setCreateVisible(false);
    // 新建的库在个人列表里 —— 只刷个人列表。
    void loadPersonalKnowledgeBases(token);
    message.success(t('common.createSuccess', { defaultValue: '创建成功' }));
  }, [loadPersonalKnowledgeBases, message, t, token]);

  const create = useKnowledgeBaseCreate({ onSuccess: handleCreateSuccess });

  const handleCreate = useCallback(() => {
    setCreateVisible(true);
  }, []);

  /*
   * 内存路由：卡片点击进详情页，而不是跳厂商外链。
   *
   * `useRouter` 来自共享层 —— 它按 base 缓存 router 单例，且用 `useState`
   * 惰性初值取（render 阶段反复 `createMemoryRouter` 会让子应用第二次打开
   * 时崩在 react-router 的私有字段上）。
   */
  const router = useRouter('/', createRouter);

  /*
   * 「对话」—— 进微应用内的「问知识库」页。
   *
   * 问知识库页住在微应用里（`/kb/:id/ask`），所以走的是子应用自己的
   * react-router，不是 shell 的 navigate —— 走 shell 会跳出微应用，
   * 回到一个 shell 里并不存在的页面。
   *
   * 用 `router.navigate` 而不是 `useNavigate()`：`KnowledgeBasePage` 在
   * `RouterProvider` **外面**，拿不到 `useNavigate`。
   */
  const handleStartChat = useCallback(
    (item: KnowledgeBaseItem) => {
      router.navigate(`/kb/${encodeURIComponent(item.id)}/ask`);
    },
    [router]
  );

  // 下发给路由元素的页面级状态；Context 必须包在 RouterProvider 外层。
  const runtime = useMemo<KnowledgeBaseRuntime>(
    () => ({
      personalItems,
      sharedItems,
      personalLoading,
      personalError,
      sharedLoading,
      sharedError,
      // 列表「有结论」= 成功加载过或明确失败过；否则失败路径下标题永远空白。
      listLoaded: (personalLoaded || Boolean(personalError)) && (sharedLoaded || Boolean(sharedError)),
      onRetryLoadPersonal: handleRetryLoadPersonal,
      onRetryLoadShared: handleRetryLoadShared,
      onRefresh: handleTabRefresh,
      onDelete: (item) => editor.handleDeleteRequest(item),
      onOpenEdit: (item) => void handleOpen(item),
      onCreate: () => void handleCreate(),
      onStartChat: (item) => handleStartChat(item),
    }),
    [
      personalItems,
      sharedItems,
      personalLoading,
      personalError,
      sharedLoading,
      sharedError,
      personalLoaded,
      sharedLoaded,
      handleRetryLoadPersonal,
      handleRetryLoadShared,
      handleTabRefresh,
      editor.handleDeleteRequest,
      handleOpen,
      handleCreate,
      handleStartChat,
    ]
  );

  return (
    <div className='h-full w-full overflow-hidden bg-bg-0'>
      <div className='flex flex-col h-full w-full'>
        {messageContext}
        <div className='flex-1 min-h-0'>
          {showEditor ? (
            <KnowledgeBaseEditorPage
              editor={editorViewModel}
              activeKnowledgeBase={activeKnowledgeBase}
              onBack={() => editor.setEditVisible(false)}
            />
          ) : (
            <KnowledgeBaseRuntimeProvider value={runtime}>
              <RouterProvider router={router} />
            </KnowledgeBaseRuntimeProvider>
          )}

          {/*
           * 删除确认 —— 设计稿的 `kb-home` 删除弹窗：
           * 标题 + 一句提醒 + 「将删除「X」，请确认以下影响：」+ 三条影响说明。
           */}
          <ConfirmModal
            visible={editor.deleteConfirmVisible}
            title={t('settings.knowledgeBaseDeleteTitle', { defaultValue: '删除知识库？' })}
            description={t('settings.knowledgeBaseDeleteSubtitle', {
              defaultValue: '删除前，请确认这些资料已不再需要。',
            })}
            okText={t('settings.knowledgeBaseDeleteConfirmButton', { defaultValue: '删除知识库' })}
            cancelText={t('common.cancel', { defaultValue: '取消' })}
            danger
            okLoading={editor.deletingKnowledgeBase}
            className={styles.deleteModal}
            onCancel={() => editor.setDeleteConfirmVisible(false)}
            onOk={() => void editor.handleDeleteConfirm()}
          >
            {activeKnowledgeBase ? (
              <div className={styles.deleteBody}>
                <p className={styles.deleteIntro}>
                  {/*
                   * 库名在设计稿里是加粗的 —— 用 Trans 让词条里的
                   * `<strong>{{name}}</strong>` 生效（子节点是词条缺失时的兜底）。
                   */}
                  <Trans i18nKey='settings.knowledgeBaseDeleteImpact' values={{ name: activeKnowledgeBase.name }}>
                    将删除「<strong>{activeKnowledgeBase.name}</strong>」，请确认以下影响：
                  </Trans>
                </p>
                <ul className={styles.deleteList}>
                  <li>
                    {/*
                     * `count` 在 i18next 里是「复数」的保留字 —— 直接传给 t()
                     * 不会替换 `{{count}}`（它去找 key_other 了）。所以这里用
                     * interpolateI18n 手工替换，跟卡片上的「N 份文档」同一套路。
                     */}
                    {interpolateI18n(
                      t('settings.knowledgeBaseDeleteImpactDocs', {
                        defaultValue: '库内 {{count}} 份文档、检索数据及此库问答记录将一并删除，无法恢复。',
                      }),
                      { count: activeKnowledgeBase.documentCount ?? 0 }
                    )}
                  </li>
                  <li>
                    {t('settings.knowledgeBaseDeleteImpactUsage', {
                      defaultValue: '删除后将无法继续使用此知识库进行检索与问答。',
                    })}
                    {activeKnowledgeBase.isShared
                      ? t('settings.knowledgeBaseDeleteImpactShared', {
                          defaultValue: '所有共享成员都会失去访问权限。',
                        })
                      : null}
                  </li>
                  <li>
                    {t('settings.knowledgeBaseDeleteImpactLocal', {
                      defaultValue: '本机原始文件和来源笔记不受影响。',
                    })}
                  </li>
                </ul>
              </div>
            ) : null}
          </ConfirmModal>

          <KnowledgeBaseCreateModal
            visible={createVisible}
            onCancel={() => setCreateVisible(false)}
            onSubmit={create.submit}
            submitting={create.submitting}
            error={create.error}
          />
        </div>
      </div>
    </div>
  );
};

export default KnowledgeBasePage;
