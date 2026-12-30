/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import type {
  FileSearchHit,
  FileTreeDelta,
  FileTreeNode,
  PreviewContentType,
  PreviewMetadata,
  SaveOutcome,
} from './types';

/**
 * 增量订阅的回调。
 *
 * `onStatus` 是**连接级**信号，与订阅的是哪个目录无关：宿主在连接断开时
 * 对任一（或全部）订阅调 `('disconnected')` 即可，包内按全局状态处理。
 */
export type FileTreeWatchHandlers<NodeRef> = {
  onDelta: (delta: FileTreeDelta<NodeRef>) => void;
  onStatus?: (status: 'connected' | 'disconnected') => void;
};

/**
 * 树的数据来源。宿主实现，包内不碰任何后端。
 *
 * `watch` 与 `search` 是可选的：不实现 `watch` 时树退化为「手动刷新」，
 * 不实现 `search` 时包内不渲染搜索框。
 */
export type FileTreeSource<NodeRef = unknown> = {
  /** 取某个目录的直接子节点。抛错时该目录显示错误占位，其余树不受影响。 */
  listChildren(ref: NodeRef): Promise<FileTreeNode<NodeRef>[]>;
  /**
   * 订阅**一个目录**的增量推送，返回解订函数。
   *
   * 包在目录**展开**时调用它、**折叠**时退订 —— 订阅集合因此等于「用户
   * 正在看的目录」，而不是「整棵树」。宿主后端若按目录订阅（桌面就是
   * `fs/subscribe { targets }`），这个形状能直接映射。
   *
   * `onStatus` 是连接级信号（见 {@link FileTreeWatchHandlers}）：宿主在连接
   * 断开时调用它，包内据此在树顶部显示「已断开，正在重连」，但**不清空已加载
   * 的树**——断线不是数据丢失。
   */
  watch?(ref: NodeRef, handlers: FileTreeWatchHandlers<NodeRef>): () => void;
  /**
   * 目录改名后的身份迁移规则：给定「改名的目录旧 ref」与「它的新 ref」，
   * 返回一个「把任意 ref 换算成改名后的 ref」的函数。
   *
   * 契约：
   * - 返回的函数作用在**该目录子树内**的 ref 上时，返回改名后的新身份；
   * - 作用在子树外的 ref 上时，**必须原样返回**（不是新身份）；
   * - `oldRef` 自身返回什么由包内决定（包的 rename 增量带 `newRef`，以它为准），
   *   但返回 `newRef` 也不冲突。
   *
   * 「哪些 ref 属于该子树」由**宿主判定**，不由包内判：包内不认识 `NodeRef` 的
   * 结构，用字符串前缀去猜（`startsWith`）对对象型 ref 会误伤整棵树。宿主最
   * 清楚自己的身份规则（路径分段、项目 id + 相对路径，等等）。
   *
   * 不实现时目录改名只换节点名、**不迁移子树**：子树的展开态会失效（表现为
   * 「改名后子目录都收起了」）。
   */
  renameRef?(oldRef: NodeRef, newRef: NodeRef): (ref: NodeRef) => NodeRef;
  /**
   * 某个 ref 的子树（含自身）里有哪些 ref。
   *
   * **为什么需要宿主给**：包内只能沿「已加载的 children」遍历 —— 中间某个目录
   * 没加载过时，从它出发走不到更深处已加载的记录，那些残留（展开标记、订阅）
   * 就清不掉。而层级关系只有宿主知道（`NodeRef` 对包内不透明），与
   * {@link FileTreeSource.renameRef} 同一个约束。
   *
   * 契约：
   * - 返回该 ref **整棵子树**的 ref（含 `ref` 自身），不只是直接子节点；
   * - 只在 `remove` 增量的级联清理里用到，宿主不必为其它场景实现。
   *
   * **信任边界（宿主视角）：你列什么，包就清什么——包不替你把关。**
   * 返回的集合**不被校验**：多列一个 ref，那个 ref 的 `children` 记录、展开态与
   * 订阅会一起被清掉（实测：删 `d` 时谓词多列了兄弟 `keep`，`keep` 会从树上
   * 消失）。包内不猜 `NodeRef` 的结构，无法判断哪些 ref 真的是后代——所以
   * 前缀匹配这类容易在边界上多算的实现由宿主自己负责（桌面按
   * `peKey` 前缀匹配时，分隔符必须带上，否则 `a\0abc` 会被算成 `a\0ab` 的子树）。
   *
   * 不实现时，包沿已加载路径级联（边界写在 README）。
   */
  subtreeRefsOf?(ref: NodeRef): NodeRef[];
  /**
   * 把树定位到某个节点：返回该节点的**祖先链**（根在前，不含节点自身）。
   *
   * 包内据此展开这些目录并选中目标节点。祖先链必须由宿主给出——`NodeRef`
   * 对包内是不透明的，包无从推断层级关系。
   */
  reveal(ref: NodeRef): Promise<NodeRef[]>;
  /** 按文件名搜索。不实现则搜索框不渲染。 */
  search?(query: string, roots: NodeRef[]): Promise<FileSearchHit<NodeRef>[]>;
};

/**
 * 展开/选中状态的持久化通道。宿主决定存哪（localStorage / 服务端）。
 *
 * 不传则纯内存态：组件 remount 后展开态丢失。
 *
 * 契约：
 * - `load` 返回 `null` 表示「没有存过」——宿主返回 `null` 而不是抛错，
 *   包据此按「空状态」处理。
 * - `save` 收到的是**变化之后**的展开态与选中态，不是旧快照。展开态是
 *   `NodeRef[]`（无序，宿主按需排序），选中态是 `NodeRef | null`。
 * - 两个方法**抛错时包内会 catch 住**并忽略：持久化是锦上添花，它坏掉不该
 *   让整棵树不可用。
 *
 * **作用域必须由宿主分 key（最容易踩的坑）**：包**没有**任何「项目」概念，
 * 也不知道当前树对应哪个作用域——记录存哪、按什么 key 存，包一无所知。
 * 宿主的存储若是单 key（比如固定 `localStorage.setItem('tree-state', ...)`），
 * 多个项目会互相覆盖：项目 A 的展开态被恢复进项目 B 的树，包还会照着它去
 * `listChildren('A 的路径')` —— 在 B 的数据源上请求一个不存在的路径，失败后
 * 变成 B 树上的一个错误占位节点。**请给每个作用域（项目 / 会话 / 任意宿主侧
 * 的划分）一个独立的 key。**
 *
 * 同一个 store 被复用于不同 `roots` 时包同样不区分（见下条），所以**一个作用域
 * 配一个 store + 一个 key** 是最省心的用法。
 *
 * **只在第一次 `init` 时恢复**：store 活过组件（宿主注入外部 store）时，组件
 * remount 会再 `init` 一次，那时活着的状态压过磁盘。副作用是「同一个 store
 * 换到另一个作用域」时**不会**恢复新作用域的状态、且旧作用域的 `expanded`
 * 仍留在视图里 —— 换作用域请换 store 实例。
 */
export type FileTreeStateAdapter<NodeRef> = {
  /** 读取状态。返回 null 表示「没有存过」。 */
  load: () => { expanded?: NodeRef[]; selected?: NodeRef | null } | null;
  /** 保存状态。 */
  save: (state: { expanded: NodeRef[]; selected: NodeRef | null }) => void;
};

/** 预览内容的读写来源。 */
export type FilePreviewAdapter<NodeRef = unknown> = {
  /**
   * 读取内容。
   * 三种「读不到」分别用 metadata 里的标记表达，不要用异常：
   * - 文件不存在 → `metadata.missingFile = true`
   * - 超过大小上限 → `metadata.oversized = true`（此时 content 为空串）
   * - 格式无法渲染 → `contentType = 'unsupported'`
   */
  read(ref: NodeRef): Promise<{
    content: string;
    contentType: PreviewContentType;
    metadata?: PreviewMetadata;
  }>;
  /**
   * 保存。用 `lastModified` 做乐观并发；文件已变更时返回 `{ kind: 'conflict' }`。
   *
   * 保存成功后**应当回传新的 `lastModified`**（`{ kind: 'ok', lastModified }`），
   * 包内会更新它并用于下一次保存——不回传会让第二次保存带着过期的并发条件，
   * 必然被判成冲突。
   */
  save(ref: NodeRef, content: string, lastModified?: number): Promise<SaveOutcome>;
};

/** 内置 viewer 的 props。所有 viewer 都是纯展示：输入已解析好的内容。 */
export type FileViewerProps<NodeRef = unknown> = {
  /** 文件内容（文本类） */
  content: string;
  /** 文件名，用于语言推断与标题 */
  fileName?: string;
  /** 语法高亮语言 */
  language?: string;
  /** 只读 */
  readOnly?: boolean;
  /** 编辑回调；不传则 viewer 进入只读态 */
  onChange?: (next: string) => void;
  /** 原始节点引用。宿主自定义 viewer 的逃生口。**不能叫 `ref`**——那是 React
   * 的保留 prop，在 React 18 上会被 React 从 props 里摘走（React 19 才把 ref
   * 当普通 prop 传给函数组件），viewer 内部会静默拿到 undefined。 */
  nodeRef?: NodeRef;
  /**
   * 文件元信息。宿主自定义 viewer 可从中读 `targetLine` / `targetColumn`
   * （打开后定位到行/列）等信息。
   */
  metadata?: PreviewMetadata;
  /**
   * 把文档里的相对图片地址解析成可加载的 URL。
   * 宿主实现（桌面端用 ChatFileRef 解析，微应用用 HTTP 地址）。
   */
  resolveAssetUrl?: (src: string) => string | undefined;
  /**
   * 配色方案。宿主告知当前是浅色还是深色——viewer 的代码高亮、shiki 主题
   * 都要靠它切换。
   *
   * 刻意**不叫 `theme`**：组合件上的 `themeVars` 是 CSS 变量表，两者同名会混。
   */
  colorScheme?: 'light' | 'dark';
};

/**
 * viewer 注册表：key 是内容类型。
 *
 * `'unsupported'` 不在 key 里——那是「读到了但渲染不了」的状态，由包内状态
 * 分派处理，为它注册 viewer 没有意义。
 */
export type FileViewerRegistry<NodeRef = unknown> = Partial<
  Record<Exclude<PreviewContentType, 'unsupported'>, React.ComponentType<FileViewerProps<NodeRef>>>
>;
