/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」面板 —— 笔记编辑区右侧的写作辅助面板。
 *
 * 结构：头部（品牌标识 + 标题 + 收起）→ 三个能力 tab → 消息列表 → 引用 chip
 * → 输入框。
 *
 * **会话形态** —— 与主应用 AI 会话、问知识库共用共享层的渲染内核：
 *
 * - `AiMessageList` —— 列表容器（滚动 + 按类型分发）；
 * - `AiMessageText` —— 正文（用户消息纯文本气泡 / 助手消息 Markdown）；
 * - `AiSendBox` —— 输入框外壳。
 *
 * 后端走 conversation 接口（`useNotesAiConversation`）—— 与前两者同一套，
 * 差别只是**建会话时不挂任何 MCP 快照**（帮写是纯 LLM 对话）。
 *
 * 文案一律走 `t('settings.*')`；`defaultValue` 用英文，与同微应用其余组件一致
 * （独立运行模式接管不到 shell 的 i18n 单例时，兜底也是英文，不会中英混排）。
 */
import {
  AiMessageList,
  AiSendBox,
  AppIcon,
  IconButton,
  copyTextToClipboard,
  cx,
  findAiModelOptionByModelName,
} from '@aionui/ui';
import { Button, Message, Tooltip } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotesAiAssistant } from '../../hooks/useNotesAiAssistant';
import { useNotesAiConversation } from '../../hooks/useNotesAiConversation';
import { collapseSelectionWhitespace, isSelectionSnapshotAlive } from '../../hooks/notesAiSelection';
import type { NotesAiTurnSelection } from '../../hooks/notesAiSelection';
import { isNotesMcpEnabled } from '../../hooks/notesMcp/notesMcpFeature';
import type { NoteContextSource } from '../../hooks/notesMcp/notesMcpHint';
import { useNotesAiModelOptions } from '../../hooks/useNotesAiModelOptions';
import type { NoteSelection, VditorEditorHandle } from '../VditorEditor';
import AiWriteModelSelect from './AiWriteModelSelect';
import AiWriteTurn from './AiWriteTurn';
import { toNotesAiListMessages, type NotesAiListMessage } from './notesAiMessages';
import { renderMarkdownHtml } from './renderMarkdownHtml';
import styles from './index.module.css';

export type AiWritePanelProps = {
  /** 当前笔记 id —— 每条笔记一条会话。 */
  noteId: string;
  /** 界面语言 —— 建会话时给助手用。 */
  locale: string;
  /** 点「收起」时回调，由页面关掉面板。 */
  onClose: () => void;
  /** 编辑器句柄 —— 结果回填（替换选中 / 插入下方）要用。 */
  editorRef: React.RefObject<VditorEditorHandle | null>;
  /** 编辑器当前的选区 —— 面板据此显示引用 chip。 */
  selection: NoteSelection | null;
  /**
   * 引用被消费时回调（发送 / 新会话）—— 页面据此清掉自己的选区快照，
   * 免得 chip 里的引用过期。
   */
  onQuoteConsumed: () => void;
  /**
   * 当前笔记的元信息 —— 给模型看的上下文提示里用（**不含正文**）。
   *
   * 不传则不带上下文段。
   */
  noteContext?: NoteContextSource | null;
};

/** 三个写作能力 —— 顺序与设计稿一致。 */
const TABS = [
  {
    key: 'notesAiWriteTabPolish',
    label: 'Polish',
    promptKey: 'notesAiWriteInstruction',
    prompt: 'Improve the wording while keeping the original meaning, making it more concise and professional.',
  },
  {
    key: 'notesAiWriteTabExpand',
    label: 'Expand',
    promptKey: 'notesAiWriteExpandPrompt',
    prompt: 'Expand this passage while keeping the original meaning, and add the details it needs.',
  },
  {
    key: 'notesAiWriteTabSummarize',
    label: 'Summarize',
    promptKey: 'notesAiWriteSummarizePrompt',
    prompt: 'Summarize the key points of this passage as a concise list.',
  },
] as const;

const AiWritePanel: React.FC<AiWritePanelProps> = ({
  noteId,
  locale,
  onClose,
  editorRef,
  selection,
  onQuoteConsumed,
  noteContext,
}) => {
  const { t } = useTranslation();
  const title = t('settings.notesAiWrite', { defaultValue: 'AI Write' });
  const collapse = t('settings.notesAiWriteCollapse', { defaultValue: 'Collapse' });

  const [question, setQuestion] = useState('');
  const [activeTab, setActiveTab] = useState<string>(TABS[0].key);
  /** 用户是否把引用去掉了 —— 去掉后这一轮就不带选区。 */
  const [quoteRemoved, setQuoteRemoved] = useState(false);
  const [messageApi, messageContext] = Message.useMessage({ maxCount: 3 });
  const message = messageApi as Required<typeof messageApi>;

  const { assistantId, defaultModelName, loading: assistantLoading, error: assistantError } = useNotesAiAssistant();
  const {
    groups: modelGroups,
    options: modelOptions,
    loading: modelLoading,
    error: modelError,
  } = useNotesAiModelOptions();

  /* 选中项的唯一键（`providerId::model`）—— 模型下拉用它当选中值。 */
  const [selectedModelKey, setSelectedModelKey] = useState('');
  /* 选中项 —— 建会话时作为 `model` 传。 */
  const [selectedModel, setSelectedModel] = useState<{ id: string; use_model: string } | null>(null);

  /**
   * 笔记 MCP 是否开启 —— 只在**建会话那一刻**才有意义。
   *
   * 后端只认建会话时挂的 MCP 快照：开关中途改，对已有会话无效（要新建会话
   * 才生效）。所以这里只在面板挂载时读一次。
   */
  const [mcpEnabled] = useState(() => isNotesMcpEnabled());

  /*
   * 默认选中项 —— 与 AI 会话一致：**助手配置的默认模型优先**，没有才取列表第一项。
   */
  useEffect(() => {
    if (selectedModelKey || modelOptions.length === 0) return;
    const picked = findAiModelOptionByModelName(modelOptions, defaultModelName) ?? modelOptions[0];
    setSelectedModelKey(picked.id);
    setSelectedModel({ id: picked.providerId, use_model: picked.modelName });
  }, [modelOptions, defaultModelName, selectedModelKey]);

  const {
    status,
    messages,
    turnSelections,
    restoring,
    hasConversation,
    send,
    abort,
    regenerate,
    canRegenerate,
    reset,
    lastError,
  } = useNotesAiConversation({
    noteId,
    assistantId: assistantId ?? '',
    model: selectedModel ?? undefined,
    locale,
    noteContext,
  });

  const isStreaming = status === 'streaming';

  /* 消息适配 —— 把会话消息转成共享层列表容器认得的形状。 */
  const listMessages = useMemo(
    () => toNotesAiListMessages(messages, isStreaming, turnSelections, status),
    [messages, isStreaming, turnSelections, status]
  );

  /**
   * 当前要引用的选区 —— 用户去掉引用 / 选区是空白 / 已经消费掉之后就没有了。
   * 空文本守卫：编辑器上报的空字符串选区（旧版本编辑器）或折叠光标都不算引用。
   */
  /*
   * 快照失效的引用一律不认 —— 用户把选中的文字删掉之后，引用框还显示着
   * 「已经被删掉的那段文字」，而点「替换选中内容」会替换掉残留的别的文字。
   * 判据见 isSelectionSnapshotAlive。
   */
  const quote = quoteRemoved || !selection?.text?.trim() || !isSelectionSnapshotAlive(selection) ? null : selection;

  /**
   * chip 上**显示**的引用文本 —— 压掉冗余空白后的原文。
   *
   * 选区横跨表格或大段空行时，原始文本里一堆换行会把正文顶出可视区，
   * 引用框看着像个空框。压完还为空 → 没有可见内容 → 不显示这个框。
   */
  const quoteText = collapseSelectionWhitespace(quote?.text ?? '');

  /*
   * 引用消费后把 chip 收起来（发送 / 新会话）；用户**新划**了一段文字时
   * 恢复显示 —— 依赖是 `selection` 对象本身，同一份快照重复触发不会复位。
   */
  useEffect(() => {
    if (selection?.text?.trim()) setQuoteRemoved(false);
  }, [selection]);

  const handleSend = useCallback(() => {
    const trimmed = question.trim();
    if (!trimmed || isStreaming) return;
    void send(trimmed, quote);
    // 引用随这一轮发出去了 —— 通知页面清快照，并本地把 chip 收起。
    onQuoteConsumed();
    setQuestion('');
    setQuoteRemoved(true);
  }, [isStreaming, onQuoteConsumed, question, quote, send]);

  /*
   * 点能力 tab —— 把对应指令填进输入框。
   * 替换判据收窄：只有输入框里**就是某个 tab 的裸指令**时才整段替换
   * （防反复点同一 tab 无限叠加）；用户已经补了自己的要求就走追加，
   * 不许把补充内容清掉。
   */
  const handleTabClick = useCallback(
    (tab: (typeof TABS)[number]) => {
      setActiveTab(tab.key);
      setQuestion((prev) => {
        const instruction = t(`settings.${tab.promptKey}`, { defaultValue: tab.prompt });
        const isBareTabInstruction = TABS.some(
          (tb) => t(`settings.${tb.promptKey}`, { defaultValue: tb.prompt }) === prev.trim()
        );
        if (isBareTabInstruction) return instruction;
        return prev.trim() ? `${prev}\n${instruction}` : instruction;
      });
    },
    [t]
  );

  /** 复制正文。 */
  const handleCopy = useCallback(
    async (text: string) => {
      try {
        // 共享层实现 —— 非安全上下文（WebUI 用 IP+HTTP）下 navigator.clipboard
        // 是 undefined，它内部会回退到 document.execCommand('copy')。
        await copyTextToClipboard(text);
        message.success(t('common.copySuccess', { defaultValue: 'Copied' }));
      } catch {
        message.error(t('common.copyFailed', { defaultValue: 'Copy failed' }));
      }
    },
    [message, t]
  );

  /** 用 AI 的正文替换选中的内容。 */
  const handleReplace = useCallback(
    (selectionToReplace: NotesAiTurnSelection, text: string) => {
      const range = selectionToReplace.range;
      if (!range) return;
      /*
       * 快照还指向当初引用的那段内容吗？—— 不指向就别动编辑器。
       *
       * 用户删掉选中的文字后，这个快照的 Range **仍然连着文档**（Vditor 只改
       * 节点的 data、不换节点），编辑器那层「Range 属于本编辑器」的校验拦不住
       * 它 —— 于是替换会落到**残留的别的文字**上，插入位置也不对。
       */
      if (!isSelectionSnapshotAlive(selectionToReplace)) {
        message.error(t('settings.notesAiWriteReplaceFailed', { defaultValue: '选中的内容已变化，无法替换' }));
        return;
      }
      let html: string;
      try {
        html = renderMarkdownHtml(text);
      } catch (error) {
        // Markdown 渲染（react-markdown）可能抛异常 —— 不能让错误冒泡崩掉面板。
        console.error('[AiWritePanel] render markdown for replace failed:', error);
        message.error(t('settings.notesAiWriteReplaceFailed', { defaultValue: '选中的内容已变化，无法替换' }));
        return;
      }
      const ok = editorRef.current?.replaceRange(range, html) ?? false;
      if (!ok) {
        message.error(t('settings.notesAiWriteReplaceFailed', { defaultValue: '选中的内容已变化，无法替换' }));
      }
    },
    [editorRef, message, t]
  );

  /** 把 AI 的正文插到选区下面。 */
  const handleInsertAfter = useCallback(
    (selectionToInsert: NotesAiTurnSelection | null, text: string) => {
      // 快照失效（引用的内容被删/被改）→ 别按那个位置插入。
      if (selectionToInsert && !isSelectionSnapshotAlive(selectionToInsert)) {
        message.error(t('settings.notesAiWriteInsertFailed', { defaultValue: '插入失败' }));
        return;
      }
      let html: string;
      try {
        html = renderMarkdownHtml(text);
      } catch (error) {
        // Markdown 渲染（react-markdown）可能抛异常 —— 不能让错误冒泡崩掉面板。
        console.error('[AiWritePanel] render markdown for insert failed:', error);
        message.error(t('settings.notesAiWriteInsertFailed', { defaultValue: '插入失败' }));
        return;
      }
      const ok = editorRef.current?.insertAfterRange(selectionToInsert?.range ?? null, html) ?? false;
      if (!ok) {
        message.error(t('settings.notesAiWriteInsertFailed', { defaultValue: '插入失败' }));
      }
    },
    [editorRef, message, t]
  );

  /** 重新生成最后一轮。 */
  const handleRegenerate = useCallback(() => {
    void regenerate();
  }, [regenerate]);

  /** 「新会话」—— 清掉会话、输入框与引用（引用随之作废，通知页面清快照）。 */
  const handleNewSession = useCallback(() => {
    reset();
    onQuoteConsumed();
    setQuestion('');
    setQuoteRemoved(true);
  }, [onQuoteConsumed, reset]);

  /*
   * 消息列表的渲染器 —— 用 useMemo 稳住：AiMessageList 每次渲染都会靠
   * renderers 重算 items，引用不稳会让整条消息流跟着重渲染。
   */
  const renderers = useMemo(
    () => ({
      text: (msg: unknown) => (
        <AiWriteTurn
          message={msg as NotesAiListMessage}
          onCopy={handleCopy}
          onRegenerate={handleRegenerate}
          onReplace={handleReplace}
          onInsertAfter={handleInsertAfter}
          canRegenerate={canRegenerate && Boolean((msg as NotesAiListMessage).isLast)}
        />
      ),
    }),
    [handleCopy, handleRegenerate, handleReplace, handleInsertAfter]
  );

  return (
    <aside className={styles.panel} aria-label={title} data-testid='notes-ai-write-panel' data-note-id={noteId}>
      {messageContext}
      <header className={styles.heading}>
        <AppIcon name='assistant-brand' size={20} className={styles.brand} />
        <h2 className={styles.title}>{title}</h2>
        {/*
         * 「新会话」—— 丢掉当前会话，另建一条（会话 id 按笔记存）。
         * 没有消息时不用出现：空会话本来就没什么可丢的。
         */}
        {messages.length > 0 ? (
          <Tooltip content={t('settings.notesAiWriteNewSession', { defaultValue: 'New session' })}>
            <IconButton
              className={styles.newSessionButton}
              icon={<AppIcon name='new-chat' size={16} />}
              label={t('settings.notesAiWriteNewSession', { defaultValue: 'New session' })}
              onClick={handleNewSession}
              // 32px（default）—— 与旁边 32px 的「收起」文字按钮齐平（small 是 28px）。
              size='default'
              data-testid='notes-ai-write-new-session'
            />
          </Tooltip>
        ) : null}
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

      {/*
       * MCP 开启时的提示行 —— 让用户知道「AI 能查到别的笔记」这件事是真的，
       * 而不是模型的幻觉。
       */}
      {mcpEnabled ? (
        <div className={styles.mcpNotice} data-testid='notes-ai-mcp-notice'>
          {t('settings.notesAiWriteMcpEnabled', { defaultValue: '已启用笔记工具，可查询笔记信息' })}
        </div>
      ) : null}

      {/* 三个能力 tab —— 点一下把对应指令填进输入框。 */}
      <div
        className={styles.tabs}
        role='tablist'
        aria-label={t('settings.notesAiWriteCapabilities', { defaultValue: 'Writing capabilities' })}
      >
        {TABS.map((tab) => (
          <Button
            key={tab.key}
            role='tab'
            aria-selected={activeTab === tab.key}
            className={cx(styles.tab, activeTab === tab.key && styles.tabActive)}
            onClick={() => handleTabClick(tab)}
            data-testid={`notes-ai-tab-${tab.key}`}
          >
            {t(`settings.${tab.key}`, { defaultValue: tab.label })}
          </Button>
        ))}
      </div>

      {/* 消息列表 —— 共享层的列表容器（滚动 + 按类型分发）。 */}
      <AiMessageList
        className={styles.scroll}
        messages={listMessages}
        renderers={renderers}
        emptySlot={
          <div className={styles.empty}>
            <h3 className={styles.emptyTitle} data-testid='notes-ai-write-empty-title'>
              {t('settings.notesAiWriteEmptyTitle', { defaultValue: 'AI 帮写' })}
            </h3>
            <p className={styles.emptyDescription}>
              {t('settings.notesAiWriteEmptyDescription', {
                defaultValue: '在正文里选中文字，说明你想要的效果，AI 会帮你改写。',
              })}
            </p>
          </div>
        }
      />

      {assistantError ? (
        <div className={styles.error} data-testid='notes-ai-write-assistant-error'>
          {t('settings.notesAiWriteNoAssistant', { defaultValue: '没有可用的助手，无法使用 AI 帮写' })}
        </div>
      ) : null}

      {status === 'error' && lastError ? (
        <div className={styles.error} data-testid='notes-ai-write-error'>
          <Button type='secondary' size='small' onClick={() => void regenerate()} data-testid='notes-ai-write-retry'>
            {t('common.retry', { defaultValue: 'Retry' })}
          </Button>
          <span>{t('settings.notesAiWriteFailed', { defaultValue: '生成失败，请重试' })}</span>
          {/*
           * 错误详情。
           *
           * 三种情况分别说：
           * - 409（会话还在跑）→ 说人话；
           * - 模型网关出错（`USER_LLM_PROVIDER_GATEWAY_ERROR`）→ 告诉用户是**他的
           *   API 网关**的问题，换个模型或去修网关；
           * - 其余 → 展示后端给的原文。
           *
           * 优先展示 `detail` —— 后端那句 message 常常是笼统的英文
           * （「The model provider returned a server error」），而 detail 里
           * 才有「哪个模型、什么原因」（`model_not_found` / 503 …）。
           */}
          {lastError.code === 'CONFLICT' ? (
            <span className={styles.errorDetail}>
              {t('settings.notesAiWriteConflict', { defaultValue: '上一轮还在后台运行，已换个会话重试' })}
            </span>
          ) : (
            <>
              {lastError.code === 'USER_LLM_PROVIDER_GATEWAY_ERROR' ? (
                <span className={styles.errorDetail}>
                  {t('settings.notesAiWriteProviderError', {
                    defaultValue: '模型服务（你的 API 网关）出错 —— 换个模型或检查网关',
                  })}
                </span>
              ) : null}
              {lastError.detail || lastError.message ? (
                <span className={styles.errorDetail}>{lastError.detail || lastError.message}</span>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {status === 'aborted' ? (
        <div className={styles.stopped} data-testid='notes-ai-write-stopped'>
          {t('settings.notesAiWriteStopped', { defaultValue: '已停止生成' })}
        </div>
      ) : null}

      {/*
       * 引用 chip —— 选区在，提示用户这一轮会带上它。
       *
       * 显示的是**压掉冗余空白后**的原文：选区横跨表格或大段空行时，原始文本
       * 里一堆换行会把正文顶出可视区，看着像个空框。压完还为空 → 这段选区
       * 没有可见内容 → 干脆不显示这个框。
       */}
      {quoteText ? (
        <div className={styles.quote} data-testid='notes-ai-write-quote'>
          <span className={styles.quoteLabel}>
            {t('settings.notesAiWriteQuotedLabel', { defaultValue: '已引用所选文字' })}
          </span>
          <span className={styles.quoteText}>{quoteText}</span>
          <Button
            type='text'
            className={styles.quoteRemove}
            onClick={() => setQuoteRemoved(true)}
            aria-label={t('settings.notesAiWriteQuoteRemove', { defaultValue: '移除引用' })}
            title={t('settings.notesAiWriteQuoteRemove', { defaultValue: '移除引用' })}
            data-testid='notes-ai-write-quote-remove'
          >
            <AppIcon name='close-small' size={14} />
          </Button>
        </div>
      ) : null}

      {/* 输入框 —— 共享层外壳，工具条里放模型选择器。 */}
      <AiSendBox
        className={styles.composer}
        inputClassName={styles.composerInput}
        actionClassName={styles.composerAction}
        value={question}
        onChange={setQuestion}
        onSend={handleSend}
        onStop={abort}
        streaming={isStreaming}
        /*
         * 助手还在加载时不能发 —— 建会话要带 assistant id，这时助手列表还没
         * 回来，发出去会建出一条「空助手」的废会话。
         */
        /*
         * 生成中也要禁用发送 —— 发送键这时是「停止」，但**回车**走的是同一个
         * `canSend` 判据：不拦的话，回车会在上一轮还没跑完时再发一条，
         * 后端直接回 409（会话还在跑）。
         */
        sendDisabled={Boolean(assistantError) || assistantLoading || restoring || isStreaming}
        sendAriaLabel={t('settings.notesAiWriteSend', { defaultValue: 'Send' })}
        stopAriaLabel={t('settings.notesAiWriteStop', { defaultValue: 'Stop generating' })}
        placeholder={t('settings.notesAiWritePromptPlaceholder', {
          defaultValue: 'Keep describing how you want it changed…',
        })}
        toolbar={
          <AiWriteModelSelect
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
            /*
             * 模型只在**建会话那一刻**生效（`conversation.create` 的 model 参数）——
             * 会话建好之后换选择器里的模型不会改到已有会话。所以有消息之后把
             * 下拉锁掉，并用 title 说明原因。
             */
            /*
             * 锁定判据是「会话已存在」，不是「消息列表非空」——
             * 刷新页面后历史还在拉时消息列表是空的，但会话明明已经存在，
             * 那时能改模型是假象（改了也不生效：发消息的接口不带模型）。
             */
            locked={hasConversation}
          />
        }
      />
    </aside>
  );
};

export default AiWritePanel;
