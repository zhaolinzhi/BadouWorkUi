/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PreviewContentType, PreviewMetadata, PreviewStatus, SaveOutcome } from '../core/types';

export type PreviewTabModel<NodeRef> = {
  id: string;
  ref: NodeRef;
  title: string;
  contentType: PreviewContentType;
  content: string;
  /** 最近一次已保存的内容，用于判断 dirty */
  savedContent: string;
  status: PreviewStatus;
  errorDetail?: string;
  metadata: PreviewMetadata;
};

export const isDirty = (tab: PreviewTabModel<unknown>): boolean => tab.content !== tab.savedContent;

/**
 * 由读取结果构造一个 tab。
 *
 * 三种「读不到」不靠异常表达：宿主在 metadata / contentType 里标注，
 * 这里翻译成状态，UI 层只管按状态渲染。
 */
export const tabFromRead = <NodeRef>(
  id: string,
  ref: NodeRef,
  content: string,
  contentType: PreviewContentType,
  metadata: PreviewMetadata = {}
): PreviewTabModel<NodeRef> => {
  let status: PreviewStatus = 'ready';
  if (metadata.missingFile) status = 'missing';
  else if (metadata.oversized) status = 'oversized';
  else if (contentType === 'unsupported') status = 'unsupported';
  return {
    id,
    ref,
    title: metadata.title || metadata.fileName || String(id),
    contentType,
    content,
    savedContent: content,
    status,
    metadata,
  };
};

/** 保存成功后 tab 的新状态：内容已落盘，dirty 消失。 */
export const applySaveResult = <NodeRef>(
  tab: PreviewTabModel<NodeRef>,
  outcome: SaveOutcome
): PreviewTabModel<NodeRef> => {
  if (outcome.kind === 'ok') {
    // 宿主回传新的修改时间：更新它，下一次保存才不会带着过期的并发条件。
    const metadata =
      outcome.lastModified === undefined ? tab.metadata : { ...tab.metadata, lastModified: outcome.lastModified };
    return { ...tab, savedContent: tab.content, metadata };
  }
  // 冲突与失败都保留 dirty：内容还在用户手里，不能假装已保存。
  if (outcome.kind === 'conflict') return { ...tab, errorDetail: 'conflict' };
  return { ...tab, errorDetail: outcome.detail ?? 'failed' };
};

/** 关闭一个 tab 时的确认需求：有未保存改动就要先确认。 */
export const needsCloseConfirm = <NodeRef>(tab: PreviewTabModel<NodeRef>): boolean => isDirty(tab);
