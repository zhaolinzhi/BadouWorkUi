/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeDelta, FileTreeNode } from '../core/types';

/** 树的快照。children 按需加载，未加载的目录 children 为 undefined。 */
export type TreeSnapshot<NodeRef> = {
  roots: FileTreeNode<NodeRef>[];
  /** ref → 子节点 */
  children: Map<NodeRef, FileTreeNode<NodeRef>[]>;
  /** 加载失败的目录：ref → 错误信息 */
  errors: Map<NodeRef, string>;
  /**
   * 收到过 `modified` 增量、且此后没有被重新加载的节点。
   * 包只负责记「这个节点变了」，含义（要不要刷新预览、要不要提示）由宿主决定。
   */
  modified: Set<NodeRef>;
};

/**
 * 显示顺序：目录优先，同类按名称比较（大小写不敏感）。
 *
 * 放在包内而不是让宿主排：`listChildren` 的返回顺序不该影响最终显示，
 * 而增量的 `add` 也必须落到正确的位置 —— 宿主排一次管不到增量。
 */
export const sortNodes = <NodeRef>(nodes: FileTreeNode<NodeRef>[]): FileTreeNode<NodeRef>[] =>
  [...nodes].toSorted((a, b) => {
    const aDir = a.kind === 'dir';
    const bDir = b.kind === 'dir';
    if (aDir !== bDir) return aDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

/**
 * 把一个节点插入 children 映射。节点按显示顺序排好再落库——宿主给什么顺序
 * 都一样，这样后续增量（尤其 `add`）才能继续插在正确的位置上。
 */
export const withChildren = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  ref: NodeRef,
  nodes: FileTreeNode<NodeRef>[]
): TreeSnapshot<NodeRef> => {
  const children = new Map(snapshot.children);
  children.set(ref, sortNodes(nodes));
  const errors = new Map(snapshot.errors);
  errors.delete(ref);
  return { ...snapshot, children, errors };
};

/** 记录一次目录加载失败。 */
export const withError = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  ref: NodeRef,
  message: string
): TreeSnapshot<NodeRef> => {
  const errors = new Map(snapshot.errors);
  errors.set(ref, message);
  return { ...snapshot, errors };
};

/**
 * 应用一条增量。
 *
 * `modified` 只往集合里记一笔、不动结构——所以父节点没加载也照样记（改名/增删
 * 依赖 children 列表，`modified` 不需要）。增删改都只作用于父节点的 children
 * 列表；父节点尚未加载时增量无处可落，直接忽略——那棵树还没取回来，落下来也会
 * 被随后的 listChildren 覆盖。
 */
export const applyDelta = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  delta: FileTreeDelta<NodeRef>
): TreeSnapshot<NodeRef> => {
  if (delta.type === 'modified') {
    const modified = new Set(snapshot.modified);
    modified.add(delta.ref);
    return { ...snapshot, modified };
  }
  const siblings = snapshot.children.get(delta.parent);
  if (!siblings) return snapshot;
  const children = new Map(snapshot.children);
  if (delta.type === 'add') {
    if (siblings.some((n) => n.ref === delta.node.ref)) return snapshot;
    children.set(delta.parent, sortNodes([...siblings, delta.node]));
  } else if (delta.type === 'remove') {
    children.set(
      delta.parent,
      siblings.filter((n) => n.ref !== delta.ref)
    );
  } else {
    children.set(
      delta.parent,
      siblings.map((n) => (n.ref === delta.ref ? { ...n, name: delta.name } : n))
    );
  }
  return { ...snapshot, children };
};

/** 深度优先收集所有已加载的节点 ref。 */
export const collectRefs = <NodeRef>(snapshot: TreeSnapshot<NodeRef>): Set<NodeRef> => {
  const out = new Set<NodeRef>();
  const walk = (nodes: FileTreeNode<NodeRef>[]) => {
    nodes.forEach((node) => {
      out.add(node.ref);
      const kids = snapshot.children.get(node.ref);
      if (kids) walk(kids);
    });
  };
  walk(snapshot.roots);
  return out;
};
