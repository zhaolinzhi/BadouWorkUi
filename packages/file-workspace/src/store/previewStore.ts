/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FilePreviewAdapter } from '../core/ports';
import type { SaveOutcome } from '../core/types';
import { applySaveResult, isDirty, type PreviewTabModel } from './previewModel';

export type PreviewStoreState<NodeRef> = {
  tabs: PreviewTabModel<NodeRef>[];
  activeTabId: string | null;
};

export type PreviewStore<NodeRef> = {
  getState(): PreviewStoreState<NodeRef>;
  subscribe(listener: () => void): () => void;
  /** 打开一个文件。已打开同 ref 的 tab 会被复用并聚焦。 */
  open(ref: NodeRef, title?: string): Promise<void>;
  /** 关闭 tab。返回是否真的关闭了（关闭需要确认时由调用方先问）。 */
  close(id: string): void;
  switchTo(id: string): void;
  /** 编辑内容。 */
  setContent(id: string, content: string): void;
  /** 保存。返回保存结果，冲突/失败由调用方提示。 */
  save(id: string): Promise<SaveOutcome>;
  /**
   * 标记内容已保存（宿主接管保存时用）。
   *
   * 语义与 {@link applySaveResult} 的 ok 分支一致：当前内容记为已保存内容
   * （脏点消失），并更新 `metadata.lastModified` 作为下一次的并发条件。
   * 宿主自己落盘后必须调它，否则 tab 上的脏点不会灭。
   */
  markSaved(id: string, lastModified?: number): void;
  /** 需要确认才能关闭的 tab */
  dirtyTabIds(): string[];
};

export const createPreviewStore = <NodeRef>(
  adapter: FilePreviewAdapter<NodeRef>,
  idOf: (ref: NodeRef) => string = (ref) => String(ref)
): PreviewStore<NodeRef> => {
  let state: PreviewStoreState<NodeRef> = { tabs: [], activeTabId: null };
  const listeners = new Set<() => void>();
  /**
   * 每个正在读取中的 tab 记一个令牌。
   *
   * 读取是异步的，期间 tab 可能被关闭、或被同名重开。读回来时令牌对不上就
   * 丢弃结果——既不复活已关闭的 tab，也不覆盖掉重开的那个。用令牌而不是对象
   * 引用比较，是因为 `setContent` 会用 `{ ...tab, content }` 造出**新对象**，
   * 引用比较会被无谓地判成「已关闭」。
   */
  const pendingReads = new Map<string, symbol>();
  const emit = () => listeners.forEach((l) => l());

  const setState = (next: PreviewStoreState<NodeRef>) => {
    state = next;
    emit();
  };

  const findTab = (id: string) => state.tabs.find((t) => t.id === id);

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async open(ref, title) {
      const id = idOf(ref);
      const existing = state.tabs.find((t) => t.id === id);
      if (existing) {
        setState({ ...state, activeTabId: id });
        return;
      }
      // 先插一个 loading tab，让面板立刻有内容区，不闪空白。
      const loading: PreviewTabModel<NodeRef> = {
        id,
        ref,
        title: title ?? String(id),
        contentType: 'code',
        content: '',
        savedContent: '',
        status: 'loading',
        metadata: {},
      };
      setState({ tabs: [...state.tabs, loading], activeTabId: id });
      // 登记本次读取的令牌。读回来时令牌对不上说明 tab 已被关闭或已被同名重开，
      // 此时丢弃结果：既不复活已关闭的 tab，也不覆盖掉重开的那个。
      const token = Symbol(id);
      pendingReads.set(id, token);
      const stillPending = () => pendingReads.get(id) === token;
      try {
        const result = await adapter.read(ref);
        if (!stillPending()) return;
        const tab: PreviewTabModel<NodeRef> = {
          ...loading,
          title: result.metadata?.title || result.metadata?.fileName || loading.title,
          contentType: result.contentType,
          content: result.content,
          savedContent: result.content,
          status: result.metadata?.missingFile
            ? 'missing'
            : result.metadata?.oversized
              ? 'oversized'
              : result.contentType === 'unsupported'
                ? 'unsupported'
                : 'ready',
          metadata: result.metadata ?? {},
        };
        setState({ tabs: state.tabs.map((t) => (t.id === id ? tab : t)), activeTabId: id });
        pendingReads.delete(id);
      } catch (error) {
        if (!stillPending()) return;
        const failed: PreviewTabModel<NodeRef> = {
          ...loading,
          status: 'error',
          errorDetail: error instanceof Error ? error.message : String(error),
        };
        setState({ tabs: state.tabs.map((t) => (t.id === id ? failed : t)), activeTabId: id });
        pendingReads.delete(id);
      }
    },
    close(id) {
      // 关闭即作废本次读取的令牌：还在飞行的 read 回来后不得复活这个 tab。
      pendingReads.delete(id);
      const tabs = state.tabs.filter((t) => t.id !== id);
      const activeTabId = state.activeTabId === id ? (tabs[tabs.length - 1]?.id ?? null) : state.activeTabId;
      setState({ tabs, activeTabId });
    },
    switchTo(id) {
      if (!findTab(id)) return;
      setState({ ...state, activeTabId: id });
    },
    setContent(id, content) {
      // 保留 activeTabId：`PreviewStoreState.activeTabId` 是必填项，
      // 只传 `{ tabs }` 编译不过。
      setState({ ...state, tabs: state.tabs.map((t) => (t.id === id ? { ...t, content } : t)) });
    },
    async save(id) {
      const tab = findTab(id);
      if (!tab) return { kind: 'failed' } as SaveOutcome;
      const outcome = await adapter.save(tab.ref, tab.content, tab.metadata.lastModified);
      // 同上：`activeTabId` 必填，保留当前值。
      setState({ ...state, tabs: state.tabs.map((t) => (t.id === id ? applySaveResult(t, outcome) : t)) });
      return outcome;
    },
    markSaved(id, lastModified) {
      setState({
        ...state,
        tabs: state.tabs.map((t) => (t.id === id ? applySaveResult(t, { kind: 'ok', lastModified }) : t)),
      });
    },
    dirtyTabIds() {
      return state.tabs.filter((t) => isDirty(t)).map((t) => t.id);
    },
  };
};
