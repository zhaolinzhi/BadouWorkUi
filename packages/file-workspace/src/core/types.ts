/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';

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
  /**
   * 被宿主判定为「已排除」的节点（对应桌面的 gitignore 排除项）。
   * 包只透传标记，不解释判定规则、也不据此隐藏节点。
   */
  excluded?: boolean;
  /** 根节点的宿主元数据。仅根节点会带；渲染时据此置灰、显示状态图标。 */
  meta?: FileTreeRootMeta;
};

/**
 * 根节点的宿主元数据。包**不解释**其业务含义（如「workspace / attached」
 * 这种项目域概念），只按通用标记渲染。
 */
export type FileTreeRootMeta = {
  /**
   * 不可达时置灰，并显示 `statusIcon`（对应桌面的 runtimeStatus 不可达态）。
   *
   * **与 `listChildren` 的契约**：置灰只在这个根**没有**加载错误时才渲染得出来。
   * `init` 对每个根都会无条件调一次 `source.listChildren`，而 `renderTitle` 的
   * 错误分支是提前 return 的，两者互斥：
   * - `listChildren` **返回空数组** → 根正常渲染，置灰 + `statusIcon` 显示（这是
   *   期望用法：不可达的信息由 `unavailable` 表达，不要靠抛错）。
   * - `listChildren` **抛错** → 该根显示红色错误占位 + 「重试」按钮，`statusIcon`
   *   与置灰**都丢失**。
   * 所以宿主描述一个「已知不可达」的根时，`listChildren` 应当返回空数组而不是抛错。
   */
  unavailable?: boolean;
  /** 置灰时显示的状态图标，由宿主自绘。 */
  statusIcon?: React.ReactNode;
  /**
   * 根是否可被移除（对应桌面的 attached 根）。
   * 只是**资格标记** —— 包不生成「从项目移除」这个菜单项（那是宿主的业务），
   * 但宿主要靠它决定菜单内容。
   */
  removable?: boolean;
};

/** 一个根节点。`name` 是显示名——包不再拿 `idOf(ref)` 兜底，无名就渲染成空标题。 */
export type FileTreeRoot<NodeRef> = {
  ref: NodeRef;
  name: string;
  meta?: FileTreeRootMeta;
};

/** 宿主推送的增量。包内只认这四种变化。 */
export type FileTreeDelta<NodeRef> =
  | { type: 'add'; parent: NodeRef; node: FileTreeNode<NodeRef> }
  | { type: 'remove'; parent: NodeRef; ref: NodeRef }
  | {
      type: 'rename';
      parent: NodeRef;
      ref: NodeRef;
      name: string;
      /** 改名后的新身份。宿主按自己的规则算出（旧 ref + 新名）。 */
      newRef: NodeRef;
    }
  /** 内容变更（不新增/删除节点）。包内只标记「这个节点变了」，不解释其含义。 */
  | { type: 'modified'; parent: NodeRef; ref: NodeRef };

/**
 * 右键菜单项。**包不造文案** —— label 由宿主翻译好传进来。
 *
 * `key` 只用于宿主内部标识与测试定位；包内部按**数组下标**分发
 * （`custom:<index>:<key>`），所以宿主给重复 key 也不会串项。
 */
export type FileTreeMenuItem = {
  /** 宿主自定义的项标识。同一个节点的项之间应唯一。 */
  key: string;
  /** 菜单项文案。宿主自己翻译（`t(key)`）后传入。 */
  label: React.ReactNode;
  /** 禁用。禁用项点击不触发 `onSelect`。 */
  disabled?: boolean;
  /** 点击回调。 */
  onSelect?: () => void;
};

/** 搜索命中。`detail` 是次要说明（如所属目录）。 */
export type FileSearchHit<NodeRef> = {
  ref: NodeRef;
  name: string;
  detail?: string;
  /**
   * 命中项的图标（宿主自绘）。命中行会把它渲染在名字前面。
   *
   * 为什么是节点而不是字符串：桌面命中行要显示「文件类型图标 + 名字」，
   * 而图标集是桌面自己的（60KB 的 vscode-icons 映射表），包不认识。
   */
  icon?: React.ReactNode;
  /**
   * 命中数已被宿主的上限截断。包据此在列表下方提示「仅显示前 N 项」
   * （N 取当前 `hits` 的长度）——否则用户会把截断后的列表当成全部结果。
   *
   * 由**宿主**在 `source.search` 的返回里标注：包内不知道宿主有没有截断、
   * 截了多少，只能靠这个标记。
   */
  limitReached?: boolean;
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
