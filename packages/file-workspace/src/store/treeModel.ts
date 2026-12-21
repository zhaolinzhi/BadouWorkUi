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
};

/** 把一个节点插入 children 映射。 */
export const withChildren = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  ref: NodeRef,
  nodes: FileTreeNode<NodeRef>[]
): TreeSnapshot<NodeRef> => {
  const children = new Map(snapshot.children);
  children.set(ref, nodes);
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
 * 增删改都只作用于父节点的 children 列表；父节点尚未加载时增量无处可落，
 * 直接忽略——那棵树还没取回来，落下来也会被随后的 listChildren 覆盖。
 */
export const applyDelta = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  delta: FileTreeDelta<NodeRef>
): TreeSnapshot<NodeRef> => {
  const siblings = snapshot.children.get(delta.parent);
  if (!siblings) return snapshot;
  const children = new Map(snapshot.children);
  if (delta.type === 'add') {
    if (siblings.some((n) => n.ref === delta.node.ref)) return snapshot;
    children.set(delta.parent, [...siblings, delta.node]);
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
