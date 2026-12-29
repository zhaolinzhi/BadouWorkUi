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
   * 收到过 `modified` 增量的节点。
   *
   * **只增不减**：包不提供清除入口，`withChildren` / `withError` 都不动它。
   * 何时清除取决于宿主怎么消费这个标记（消费完就 take 掉？渲染一次就清？）——
   * 那是宿主的协议，包不该发明。宿主要清就自己拿旧集合重建快照。
   *
   * 这是**必填**字段。`TreeSnapshot` 目前未从包出口导出，所以加它没有破坏性；
   * 统一导出之后再加必填字段就是 breaking change。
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
 * 增删改都只作用于父节点的 children 列表；父节点尚未加载时增量无处可落，
 * 直接忽略——那棵树还没取回来，落下来也会被随后的 listChildren 覆盖。
 * `modified` 是例外：它只往集合里记一笔、不需要 children 列表，所以父节点
 * 没加载也照样记。
 *
 * `remove` 是第二个例外：它**无条件级联**清理被删节点的已加载记录。父节点没
 * 加载只说明「那个节点当前不在可见的树里」，不代表子树里已加载的记录该留着
 * ——那些是真实数据，留着就是悬空引用。
 *
 * 级联的**边界**：它沿**已加载**的路径走。中间某个目录自己没加载过时，从它
 * 出发遍历不到更深处已加载的数据，那些记录会残留。
 *
 * 这里只处理**名字与结构**；身份（ref）的迁移由 `migrateSubtreeRefs` 负责，
 * 两件事分开做，顺序不能反（rename 是按旧 ref 在父的列表里找节点的）。
 *
 * 已知取舍：每条 `modified` 都会产生一次新快照，`treeStore` 收到就 emit 一次，
 * 于是 N 条 `modified` 触发 N 次全量重渲。成本不在 Set 复制上，而在重渲次数。
 * 真要批处理得改 `onDelta` 的接口形状（一次给一批增量），超出本模块能解决的范围。
 */
export const applyDelta = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  delta: FileTreeDelta<NodeRef>,
  /**
   * `remove` 时**额外**要级联清掉的 ref（宿主给的子树集合）。
   *
   * 包内沿**已加载的**路径算不出完整子树（中间某目录没加载过时，从它出发
   * 走不到更深处已加载的记录），宿主知道层级关系，把那些 ref 列在这里，与
   * 包内算出的集合**取并集**。只影响 `remove` 分支。
   */
  extraDoomed?: ReadonlySet<NodeRef>
): TreeSnapshot<NodeRef> => {
  if (delta.type === 'modified') {
    const modified = new Set(snapshot.modified);
    modified.add(delta.ref);
    return { ...snapshot, modified };
  }
  if (delta.type === 'remove') {
    // 级联：删掉一个目录时，它子树里已加载的记录也得一起清掉，否则树里留下
    // 指向已不存在节点的悬空数据。
    //
    // **不受「父节点是否已加载」限制**：子树里那些已加载的记录是真实存在的数据，
    // 父节点没加载只说明「这个节点当前不在可见的树里」，不代表那些记录该留着。
    // 父节点没加载时无从删父的 children 列表 —— 那部分本来也没有。
    const doomed = collectSubtreeRefs(snapshot, delta.ref);
    // 宿主给的子树集合与包内算出的**取并集**：宿主知道完整层级，能把「包内
    // 沿已加载路径走不到」的那部分后代也列进来。
    extraDoomed?.forEach((ref) => doomed.add(ref));
    const children = new Map(snapshot.children);
    const errors = new Map(snapshot.errors);
    doomed.forEach((ref) => {
      children.delete(ref);
      errors.delete(ref);
    });
    const siblings = children.get(delta.parent);
    if (siblings)
      children.set(
        delta.parent,
        siblings.filter((n) => !doomed.has(n.ref))
      );
    return { ...snapshot, children, errors };
  }
  const siblings = snapshot.children.get(delta.parent);
  if (!siblings) return snapshot;
  const children = new Map(snapshot.children);
  if (delta.type === 'add') {
    if (siblings.some((n) => n.ref === delta.node.ref)) return snapshot;
    children.set(delta.parent, sortNodes([...siblings, delta.node]));
  } else {
    // rename 改变了名称，也就改变了这个节点的排序位置，必须重排。
    //
    // 本包是**落库时**排序（`withChildren` / 每条增量各排一次），不是宿主那种
    // 投影时排序。投影时排序每次渲染都重算，改名自动跟随；落库时排序则要求
    // 每一条会改变名称或序关系的增量都自己覆盖到 —— 漏掉哪条，那里就顺序漂移。
    //
    // 这里只改**名字**：身份（ref）的迁移由 `migrateSubtreeRefs` 负责，两件事
    // 分开做。顺序也不能反——applyDelta 是按旧 ref 在父的列表里找节点的。
    children.set(delta.parent, sortNodes(siblings.map((n) => (n.ref === delta.ref ? { ...n, name: delta.name } : n))));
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

/**
 * 收集某节点的子树（含自身）的 ref。
 *
 * 用于 remove 的级联清理：删掉一个目录时，它的子节点在 `children` 里的记录
 * 也必须一起清掉，否则树里会留下指向已不存在节点的悬空数据。
 *
 * **沿已加载的路径走**：某个目录自己没加载过时（`children` 里没有它的条目），
 * 遍历就到不了那里，更深处的已加载数据收不到。级联的边界因此是「已加载的
 * 那部分子树」，不是「整棵子树」。
 */
export const collectSubtreeRefs = <NodeRef>(snapshot: TreeSnapshot<NodeRef>, ref: NodeRef): Set<NodeRef> => {
  const out = new Set<NodeRef>([ref]);
  const walk = (nodes: FileTreeNode<NodeRef>[]) => {
    nodes.forEach((node) => {
      if (out.has(node.ref)) return;
      out.add(node.ref);
      const kids = snapshot.children.get(node.ref);
      if (kids) walk(kids);
    });
  };
  const walkFrom = (parent: NodeRef) => {
    const kids = snapshot.children.get(parent);
    if (kids) walk(kids);
  };
  walkFrom(ref);
  return out;
};

/**
 * 把子树内的 ref 迁移到改名后的身份。
 *
 * 目录改名后，它下面所有已加载节点的 key 都带着旧前缀 —— 不迁移的话，
 * 子树的展开态会全部失效（看起来像「改名后折叠了」）。
 *
 * **谁决定「哪些 ref 受影响」**：宿主，不是包内。包内若用字符串前缀去猜
 * （`String(ref).startsWith(...)`），对字符串型 ref 尚可，对**对象型 ref 会
 * 误伤整棵树**（所有对象 ref 的 `String()` 都是 `'[object Object]'`）。所以契约是：
 *
 * - `rename(ref)` 作用在**该目录子树内**的 ref 上 → 返回改名后的新身份；
 * - 作用在子树外的 ref 上 → **必须原样返回**。
 *
 * 照这条契约实现的宿主函数也可以是朴素的「按前缀替换」（不匹配的 ref 原样
 * 返回），包内不挑实现方式。
 *
 * `oldRef` 自身一律映射到 `newRef`（rename 增量里带着它，是权威值），不依赖
 * 宿主的回调。
 *
 * 迁移的不只是 `children` 的键：节点对象上的 `ref` 字段、根节点、加载失败的
 * 目录、`modified` 标记都要一起换。不换节点对象的 ref 的话，UI 渲染出来的还是
 * 旧身份，展开态与它对不上——症状和「没迁移」一模一样。
 *
 * 返回的 `mapRef` 让调用方（store）能对**快照之外**的状态做同样的迁移：当前
 * 选中项、已建立的目录订阅。
 */
export const migrateSubtreeRefs = <NodeRef>(
  snapshot: TreeSnapshot<NodeRef>,
  expanded: Set<NodeRef>,
  oldRef: NodeRef,
  newRef: NodeRef,
  rename: (ref: NodeRef) => NodeRef
): { snapshot: TreeSnapshot<NodeRef>; expanded: Set<NodeRef>; mapRef: (ref: NodeRef) => NodeRef } => {
  // `oldRef` 自身直接映射到 `newRef`（增量里带着它，是权威值），不依赖宿主
  // 的回调——回调只需要处理「后代怎么换算」。
  const mapRef = (ref: NodeRef): NodeRef => (ref === oldRef ? newRef : rename(ref));

  const children = new Map<NodeRef, FileTreeNode<NodeRef>[]>();
  snapshot.children.forEach((nodes, key) => {
    children.set(
      mapRef(key),
      nodes.map((node) => (node.ref === oldRef ? { ...node, ref: newRef } : { ...node, ref: mapRef(node.ref) }))
    );
  });

  const roots = snapshot.roots.map((node) => ({ ...node, ref: mapRef(node.ref) }));

  const errors = new Map<NodeRef, string>();
  snapshot.errors.forEach((message, key) => errors.set(mapRef(key), message));

  const nextExpanded = new Set<NodeRef>();
  expanded.forEach((ref) => nextExpanded.add(mapRef(ref)));

  const modified = new Set<NodeRef>();
  snapshot.modified.forEach((ref) => modified.add(mapRef(ref)));

  return { snapshot: { ...snapshot, roots, children, errors, modified }, expanded: nextExpanded, mapRef };
};
