/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Skeleton } from '@arco-design/web-react';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { FilePreviewAdapter, FileViewerProps, FileViewerRegistry } from '../../core/ports';
import type { PreviewContentType, SaveOutcome } from '../../core/types';
import { useLabels } from '../../i18n/useLabels';
import { isDirty } from '../../store/previewModel';
import { createPreviewStore } from '../../store/previewStore';
import { FilePreviewTabs } from '../FilePreviewTabs/FilePreviewTabs';
import { FilePreviewToolbar } from '../FilePreviewToolbar/FilePreviewToolbar';
import { FileStateMessage } from '../FileStateMessage/FileStateMessage';
import { CodeViewer, DiffViewer, ImageViewer, MarkdownViewer } from '../viewers';
import styles from './FilePreviewPanel.module.css';

export type FilePreviewPanelProps<NodeRef = unknown> = {
  adapter: FilePreviewAdapter<NodeRef>;
  /** 要显示的文件；变化时重新读取 */
  fileRef?: NodeRef;
  /** 宿主注入的 viewer（pdf / word / excel / ppt 等） */
  viewers?: FileViewerRegistry<NodeRef>;
  /** 宿主注入的资源解析（markdown 相对图片） */
  resolveAssetUrl?: (src: string) => string | undefined;
  /** 配色方案。宿主告知当前浅色还是深色——viewer 的代码高亮靠它切换。 */
  colorScheme?: 'light' | 'dark';
  /**
   * 保存回调：宿主决定何时保存、以及怎么提示冲突。
   *
   * 必须带上**内容与节点引用**——内容在面板的私有 store 里，宿主只拿到 tab id
   * 的话就没法实现「覆盖保存」「另存为」这类 UX。
   *
   * 传了它就完全由宿主保存，面板不再调用 `adapter.save`；不传时面板自己走
   * `adapter.save`，并把冲突/失败渲染成错误态。
   *
   * **结果必须回传**（`SaveOutcome`，可以同步返回或包在 Promise 里）：
   * - `{ kind: 'ok' }` → 面板把当前内容记为已保存，tab 上的脏点消失；
   * - `{ kind: 'conflict' }` / `{ kind: 'failed' }` → 面板渲染冲突/失败提示，
   *   且保留脏点。
   *
   * 只调用不回传（返回 `undefined`）等同于「面板不知道结果」：脏点不会灭，
   * 也不会有任何提示——这是最容易踩的坑。
   */
  onSave?: (id: string, content: string, ref: NodeRef) => Promise<SaveOutcome> | SaveOutcome;
  /**
   * 「打开」请求的序号。
   *
   * 宿主每次想让面板打开文件时把它 +1，面板据此重新执行 `store.open`：
   * - tab 已经开着 → 只是聚焦（幂等，不重读）；
   * - tab 已经被关掉 → 重新打开并读取。
   *
   * 不传时面板只在 `fileRef` 变化时打开。宿主若要支持「关掉某个文件后再点
   * 同一个文件重新打开」，**必须**靠它重新触发：`fileRef` 的值没变时 React
   * 不会重跑副作用，光把 `fileRef` 设成同一个值完全没有效果。（组合件
   * `FileWorkspace` 每次选中文件都会自增它，直接用 `FilePreviewPanel` 的
   * 宿主同样要自己维护。）
   */
  openSeq?: number;
  /**
   * 节点身份 → 字符串 id，也是 tab 的 id。
   *
   * 默认 `String(ref)`，**对对象型 ref 是错的**（`[object Object]`）——每个文件
   * 都命中同一个 tab id，永远开不出第二个。宿主用对象型身份时必须传自己的
   * id 函数，且要与 `FileTree` 用的是同一个。
   */
  idOf?: (ref: NodeRef) => string;
  className?: string;
};

/** 内置 viewer 与内容类型的对应关系。宿主注入的 viewer 优先。 */
const BUILTIN_VIEWERS: Partial<Record<PreviewContentType, React.ComponentType<FileViewerProps>>> = {
  markdown: MarkdownViewer,
  code: CodeViewer,
  csv: CodeViewer,
  diff: DiffViewer,
  image: ImageViewer,
};

/**
 * 有「原文」视图的类型。工具栏只对这几类显示原文/预览切换。
 */
const SOURCE_TYPES = new Set<PreviewContentType>(['markdown', 'html', 'diff']);

/**
 * 内容可编辑的类型：只有这些能把编辑写回 store，也只有这些需要保存按钮。
 */
const EDITABLE_TYPES = new Set<PreviewContentType>(['markdown', 'code', 'csv']);

/**
 * 预览面板：把预览 store、内置/宿主 viewer、三态提示、tab 栏与工具栏组装起来。
 *
 * 面板自己持有一个 {@link createPreviewStore}——store 里的 tab 是**多标签**的，
 * 宿主切文件只是往 store 里加一个 tab，不会把上一个 tab 顶掉。
 */
export const FilePreviewPanel = <NodeRef,>({
  adapter,
  fileRef,
  viewers,
  resolveAssetUrl,
  colorScheme,
  onSave,
  openSeq,
  idOf: idOfProp,
  className,
}: FilePreviewPanelProps<NodeRef>) => {
  const labels = useLabels();
  /**
   * idOf 用 ref 兜住「最新的值」，对外暴露一个**恒定**的函数：
   * 宿主多半传内联箭头（每次渲染新身份），直接进 `useMemo` 依赖会把
   * store 反复重建——tabs 是 store 私有状态，重建即全部丢失。
   */
  const idOfPropRef = useRef(idOfProp);
  idOfPropRef.current = idOfProp;
  const idOf = useCallback((ref: NodeRef) => (idOfPropRef.current ? idOfPropRef.current(ref) : String(ref)), []);
  const store = useMemo(() => createPreviewStore(adapter, idOf), [adapter, idOf]);
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const [viewMode, setViewMode] = useState<'source' | 'preview'>('preview');
  /**
   * 最近一次保存的结果。
   *
   * 冲突/失败要渲染成错误态，所以两种保存路径的结果都记在这里。用 tab id
   * 而不是 tab 对象做键——`store.setContent` 会造出新的 tab 对象，拿对象引用
   * 比对会把同一次保存的反馈弄丢。
   */
  const [saveFeedback, setSaveFeedback] = useState<{ id: string; outcome: SaveOutcome } | null>(null);

  useEffect(() => {
    if (fileRef === undefined) return;
    // `store.open` 对已打开的同 ref 是幂等的（只聚焦，不重读），所以这里不必
    // 自己记「上次打开过哪个 ref」——那样反而会让「关掉再打开同一个文件」失效。
    //
    // `openSeq` 也要进依赖：宿主要的是「再打开一次」这个**动作**，而
    // `fileRef` 的值没变时 React 不会重跑这个副作用。不带它的话，关掉 tab
    // 之后再点同一个文件会毫无反应。
    void store.open(fileRef);
  }, [fileRef, store, openSeq]);

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);

  const handleSave = useCallback(() => {
    const tab = activeTab;
    if (!tab) return;
    const id = tab.id;
    // 宿主接管保存：面板不再调 adapter.save，但要等宿主回传结果——
    // 回传 ok 才能把 tab 记成已保存（脏点消失），回传 conflict/failed
    // 则走与内部保存一致的提示路径。内容与节点引用一起交出去——内容只在
    // 面板的私有 store 里。
    if (onSave) {
      void (async () => {
        let outcome: SaveOutcome;
        try {
          const result = await onSave(id, tab.content, tab.ref);
          // 宿主没回传结果（返回 undefined）：当作失败处理。静默地什么都不做
          // 会让用户以为存上了——脏点还亮着却没有任何提示。
          outcome = result ?? { kind: 'failed' };
        } catch (error) {
          outcome = { kind: 'failed', detail: error instanceof Error ? error.message : String(error) };
        }
        // 保存期间 tab 被关掉了就别记反馈——否则同名重开的新 tab 会继承旧结果。
        if (!store.getState().tabs.some((t) => t.id === id)) return;
        // 宿主已经落盘：把当前内容记成已保存内容，脏点随之消失。
        if (outcome.kind === 'ok') store.markSaved(id, outcome.lastModified);
        setSaveFeedback({ id, outcome });
      })();
      return;
    }
    void store.save(id).then((outcome) => {
      // 保存期间 tab 被关掉了就别记反馈——否则同名重开的新 tab 会继承旧结果。
      if (!store.getState().tabs.some((t) => t.id === id)) return;
      setSaveFeedback({ id, outcome });
    });
  }, [activeTab, onSave, store]);

  const handleCloseTab = useCallback(
    (id: string) => {
      store.close(id);
      // 关闭即清掉这条 tab 的保存反馈：同名重开是全新的 tab，不该继承旧提示。
      setSaveFeedback((prev) => (prev?.id === id ? null : prev));
    },
    [store]
  );

  const renderViewer = () => {
    if (!activeTab) return null;
    const contentType = activeTab.contentType;
    const editable = EDITABLE_TYPES.has(contentType);
    const viewerProps = {
      content: activeTab.content,
      fileName: activeTab.metadata.fileName,
      language: activeTab.metadata.language,
      readOnly: activeTab.metadata.oversized,
      // 只有可编辑的类型才把编辑写回 store；其余类型 viewer 进入只读态。
      onChange: editable ? (next: string) => store.setContent(activeTab.id, next) : undefined,
      metadata: activeTab.metadata,
      resolveAssetUrl,
      colorScheme,
    };

    // 原文视图：这几类类型有源码形态，用纯文本 viewer 渲染原始内容。
    // 只读——分屏原文编辑是宿主（MarkdownEditor）的事，不在包内。
    if (viewMode === 'source' && SOURCE_TYPES.has(contentType)) {
      return <CodeViewer {...viewerProps} nodeRef={activeTab.ref} readOnly onChange={undefined} />;
    }

    // 宿主注入的 viewer 优先于内置的。
    const HostViewer = contentType === 'unsupported' ? undefined : viewers?.[contentType];
    if (HostViewer) {
      return <HostViewer {...viewerProps} nodeRef={activeTab.ref} />;
    }
    const BuiltinViewer = BUILTIN_VIEWERS[contentType];
    if (BuiltinViewer) {
      return <BuiltinViewer {...viewerProps} nodeRef={activeTab.ref} />;
    }
    // 读到了但没有 viewer 能渲染——按「不支持预览」处理。
    return <FileStateMessage status='unsupported' />;
  };

  const renderBody = () => {
    if (!activeTab) return null;
    if (activeTab.status === 'loading') {
      return (
        <div className={styles.loading} data-testid='file-preview-loading'>
          <Skeleton animation text={{ rows: 3 }} />
        </div>
      );
    }
    if (activeTab.status === 'missing') return <FileStateMessage status='missing' />;
    if (activeTab.status === 'oversized') return <FileStateMessage status='oversized' />;
    if (activeTab.status === 'unsupported') return <FileStateMessage status='unsupported' />;
    if (activeTab.status === 'error') {
      // 读取失败：errorDetail 是错误消息本身，标题用默认的「加载失败」。
      return <FileStateMessage status='error' detail={activeTab.errorDetail} />;
    }
    // 保存反馈：冲突与失败盖在内容上；保存成功则不提示。
    const feedback = saveFeedback?.id === activeTab.id ? saveFeedback.outcome : undefined;
    if (feedback?.kind === 'conflict') {
      return (
        <FileStateMessage
          status='error'
          title={labels.saveConflict}
          // FileStateMessage 总会渲染一行 detail，缺省时兜底是「加载失败」——
          // 对冲突场景是错的文案，这里补一行与冲突状态一致的说明。
          detail={labels.unsavedChanges}
        />
      );
    }
    if (feedback?.kind === 'failed') {
      return <FileStateMessage status='error' title={labels.saveFailed} detail={feedback.detail} />;
    }
    return <div className={styles.content}>{renderViewer()}</div>;
  };

  const rootClassName = className ? `${styles.root} ${className}` : styles.root;

  return (
    <div className={rootClassName} data-testid='file-preview-panel'>
      <FilePreviewTabs
        tabs={state.tabs.map((tab) => ({ id: tab.id, title: tab.title, isDirty: isDirty(tab) }))}
        activeTabId={state.activeTabId}
        onSwitchTab={(id) => store.switchTo(id)}
        onCloseTab={handleCloseTab}
      />
      {activeTab && activeTab.status === 'ready' && (
        <FilePreviewToolbar
          contentType={activeTab.contentType}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          rightExtra={
            EDITABLE_TYPES.has(activeTab.contentType) ? (
              <Button className={styles.saveButton} size='mini' type='text' onClick={handleSave}>
                {labels.save}
              </Button>
            ) : undefined
          }
        />
      )}
      <div className={styles.body}>{renderBody()}</div>
    </div>
  );
};
