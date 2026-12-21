/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 树节点。`ref` 是宿主自定义的身份标识，包内只透传、不解释其结构。
 */
export type FileTreeNode<NodeRef> = {
  ref: NodeRef;
  /** 展示名 */
  name: string;
  kind: 'dir' | 'file';
  /** 子节点是否已取回。dir 节点在 children 到达前显示为「可展开但为空」 */
  childrenLoaded?: boolean;
};

/** 宿主推送的增量。包内只认这三种变化。 */
export type FileTreeDelta<NodeRef> =
  | { type: 'add'; parent: NodeRef; node: FileTreeNode<NodeRef> }
  | { type: 'remove'; parent: NodeRef; ref: NodeRef }
  | { type: 'rename'; parent: NodeRef; ref: NodeRef; name: string };

/** 搜索命中。`detail` 是次要说明（如所属目录）。 */
export type FileSearchHit<NodeRef> = {
  ref: NodeRef;
  name: string;
  detail?: string;
};

/**
 * 内容类型。与桌面端 `PreviewContentType` 一一对应，宿主 adapter 负责映射。
 * 精简包内置 markdown / html / code / csv / diff / image 的渲染器，
 * 其余类型由宿主通过 `viewers` 注入。
 */
export type PreviewContentType =
  | 'markdown'
  | 'diff'
  | 'code'
  | 'html'
  | 'pdf'
  | 'ppt'
  | 'word'
  | 'excel'
  | 'image'
  | 'csv'
  | 'unsupported'
  | 'url'
  | 'browser';

/** 保存结果。用返回值表达业务失败，不抛异常。 */
export type SaveOutcome =
  | {
      kind: 'ok';
      /**
       * 保存后的新修改时间。宿主提供时用于下一次保存的乐观并发条件——
       * 不回传的话，第二次保存会带着过期的 `lastModified`，必然假冲突。
       */
      lastModified?: number;
    }
  | { kind: 'conflict' }
  | { kind: 'failed'; detail?: string };

/** 预览 tab 的内容状态。 */
export type PreviewStatus = 'loading' | 'ready' | 'missing' | 'oversized' | 'unsupported' | 'error';

/** 预览内容的元信息。全部可选——宿主能提供多少就给多少。 */
export type PreviewMetadata = {
  title?: string;
  fileName?: string;
  language?: string;
  /** 超过大小上限：内容从未被读取，只渲染 oversized 态 */
  oversized?: boolean;
  sizeBytes?: number;
  thresholdBytes?: number;
  /** 上次已知修改时间，保存时作为乐观并发条件 */
  lastModified?: number;
  /** 打开后定位到的行/列 */
  targetLine?: number;
  targetColumn?: number;
  /** 文件不存在或读不到 */
  missingFile?: boolean;
};
