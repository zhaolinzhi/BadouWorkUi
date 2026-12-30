/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Tree } from '@arco-design/web-react';
import type { TreeProps } from '@arco-design/web-react';
import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useLabels } from '../../i18n/useLabels';
import type { FileWorkspaceLabels } from '../../i18n/labels';
import { themeToStyle, type FileWorkspaceTheme } from '../../theme';
import type { FileTreeSource, FileTreeStateAdapter } from '../../core/ports';
import { createTreeStore, type TreeStore } from '../../store/treeStore';
import type { FileTreeNode, FileTreeRoot, FileTreeMenuItem } from '../../core/types';
import { FileTreeContextMenu } from '../FileTreeContextMenu/FileTreeContextMenu';
import styles from './FileTree.module.css';

/** Arco 的树数据形状（`treeData` 的元素类型）。 */
type TreeData = NonNullable<TreeProps['treeData']>;

export type FileTreeProps<NodeRef = unknown> = {
  source: FileTreeSource<NodeRef>;
  /**
   * 根节点。`name` 是显示名；`meta` 携带宿主元数据（置灰、状态图标等）。
   *
   * **只改 `name` / `meta` 不会重建树**：包只换根的「壳」，已加载的 children
   * 与展开态原样保留（根的身份集合变了——增删了根——才会重建 store）。
   */
  roots: FileTreeRoot<NodeRef>[];
  selected?: NodeRef | null;
  onSelect?: (ref: NodeRef, node: FileTreeNode<NodeRef>) => void;
  /**
   * 右键菜单项。**整行右击**弹出，菜单由包渲染。
   *
   * 全部菜单项都走这里 —— 包不认识「重命名 / 删除」这类业务语义。宿主按节点
   * 决定给哪些项（函数形式，签名 `(node) => items`）。
   *
   * 返回空数组 = 该节点没有菜单，右击不弹菜单。
   *
   * **求值时机**：**每次渲染时按节点求值**，不是每次右击 —— Arco 的
   * `renderTitle` 对每个可见节点都会调一遍，所以调用次数是
   * 「可见节点数 × 渲染次数」。宿主在这个函数里做重活（查权限、发请求）会按
   * 这个量级被放大，详见 README 的「已知限制」。
   *
   * 包负责三件宿主不必操心的事：
   * - 菜单项点击的冒泡守卫（点菜单项不会连带选中节点 / 打开预览；**禁用项同样受保护**）；
   * - 菜单的紧凑样式（不套 Arco 的 40px 高行侧栏菜单样式，也不吃 200px 高度帽）；
   * - 菜单项按点击的**那一项**精确分发（宿主给重复 key 也不串）。
   */
  contextMenuItems?: (node: FileTreeNode<NodeRef>) => FileTreeMenuItem[];
  /**
   * 文件类型图标解析器。
   *
   * 第二个参数给节点的**展开态** —— 文件夹的图标通常分「合上 / 展开」两张
   * （桌面就是 `getFolderIconName(expanded)`），没有它文件夹图标永远画成合上的。
   *
   * 只接第一个参数的旧写法**仍然合法**（少接参数是允许的）。
   */
  fileIconResolver?: (node: FileTreeNode<NodeRef>, ctx: { expanded: boolean }) => React.ReactNode;
  /**
   * 节点身份 → 字符串 id。
   *
   * 默认 `String(ref)`，**对对象型 ref 是错的**（`[object Object]`）——所有节点
   * 会拿到同一个 id，树无法区分节点、预览 tab 坍缩成一个。宿主用对象型身份
   * 时必须传自己的 id 函数。
   */
  idOf?: (ref: NodeRef) => string;
  /**
   * 从拖拽事件解析出文件路径（如 Electron 的 `File.path`）。
   *
   * 浏览器里 `File.path` 恒为空 —— 拖拽导入是 Electron-only 的能力，包内**不做
   * 平台判断**：宿主在不支持的运行时应返回空数组表示「不支持」，包拿到空数组
   * 就什么也不做（连 `onDropFiles` 都不调）。
   */
  resolveDroppedFiles?: (e: React.DragEvent) => string[];
  /**
   * 拖到某个节点上时触发。文件该落到哪儿由宿主决定（目录节点通常收进自己，
   * 文件节点通常收进父目录）—— 包只给出被拖到的节点，不做路径运算。
   */
  onDropFiles?: (target: NodeRef, paths: string[]) => void;
  /** 拖到树的空白处（没有落在任何节点标题上）。 */
  onDropFilesAtRoot?: (paths: string[]) => void;
  /**
   * 展开态 / 选中态的持久化通道。宿主决定存哪（localStorage / 服务端）。
   *
   * 不传则纯内存态：组件 remount 后展开态丢失（树会回到刚打开的样子）。
   *
   * 契约见 {@link FileTreeStateAdapter}。**只在包自建 store 时生效**——
   * 注入了 `store` 时，持久化通道随那个 store 一起由宿主决定。
   *
   * **记录必须按作用域分 key**：包没有「项目」概念，单 key 存储会让多个项目
   * 互相覆盖（A 的展开态恢复进 B 的树）。见 {@link FileTreeStateAdapter}。
   */
  stateAdapter?: FileTreeStateAdapter<NodeRef>;
  /**
   * 外部 store：宿主自建并持有，包只借用。
   *
   * **为什么需要它**：默认路径下 store 挂在组件的 `useMemo` 里，组件 remount
   * （宿主切会话、切项目）就重建——树被整个重载一遍，看起来是「闪一下」。
   * 把 store 提到宿主侧（模块级单例 / 按项目缓存），状态就能活过组件。
   *
   * **生命周期语义（重要）**：注入外部 store 后，**包不接管它的生命周期**——
   * 不 `init`、不自动展开根、卸载时也不 `dispose`。这三件事都在宿主那边：
   *
   * ```ts
   * const store = createTreeStore(source, { roots, stateAdapter });
   * // 换项目 / 首次打开时才 init —— 同项目重挂载不再重复拉数据，树不闪
   * if (openedProjectId !== projectId) {
   *   await store.init(roots);
   *   await store.expand(rootRef);
   * }
   * ```
   *
   * `source` 变了包也**不会**重建 store：重建等于注入没意义。要换数据源，
   * 宿主换一个 store 实例传进来（新的 `store` prop）。
   */
  store?: TreeStore<NodeRef>;
  className?: string;
  /**
   * 主题变量覆盖，以行内 style 挂在根元素上。
   *
   * 刻意**不叫 `theme`**：viewer 侧的明暗是 `colorScheme`，两个都叫 theme
   * 迟早传错。契约同 `FileWorkspace` 的同名 prop。
   */
  themeVars?: FileWorkspaceTheme;
  /**
   * 词条覆盖。树自己的文案（「重试」「已断开，正在重连」）走这里。
   *
   * 与 `FileWorkspaceLabelsProvider` 是**两层**：provider 那层先兜底，这个
   * prop 再覆盖它。所以宿主直接用 `FileTree` 时传 prop，套了 provider 的
   * 场景（如 `FileWorkspace`）不必重复传。契约同 `FileWorkspace` 的同名 prop。
   */
  labels?: Partial<FileWorkspaceLabels>;
};

/**
 * `FileTree` 通过 ref 暴露的操作。宿主用它定位节点（搜索命中后展开祖先链）。
 *
 * 能力边界：这几个方法**只改树上的展开态与选中态**，不触发宿主的 `onSelect`
 * 回调——那是「用户点了节点」的信号，程序化的定位不是。宿主想让预览跟着走，
 * 自己在 `reveal` 返回后喂给预览面板。
 *
 * `reveal` 的祖先链由 `source.reveal` 给出（`NodeRef` 对包内不透明，层级关系
 * 只能由宿主提供）。宿主没给出层级时它退化成「只选中」，树不会定位。
 */
export type FileTreeHandle<NodeRef = unknown> = {
  /** 定位到某个节点：展开祖先链并选中。祖先链由 `source.reveal` 给出。 */
  reveal: (ref: NodeRef) => Promise<void>;
  /** 展开一个目录（懒加载子节点）。 */
  expand: (ref: NodeRef) => Promise<void>;
  /**
   * 重新拉取一个目录的内容（整体替换），不改变展开态。
   *
   * 给「数据可能已过期」的场合：WS 重连后、overflow 重扫、宿主自己知道内容
   * 旧了的时候。
   */
  reload: (ref: NodeRef) => Promise<void>;
  /** 折叠一个目录。 */
  collapse: (ref: NodeRef) => void;
  /** 设置选中项，不展开祖先链。传 `null` 取消选中。 */
  select: (ref: NodeRef | null) => void;
};

/**
 * 组件本体。**不要直接用它渲染** —— 泛型组件过不了 `forwardRef` 的类型，
 * 渲染请用下面转型后的 `FileTree`。
 */
const FileTreeInner = <NodeRef,>(
  {
    source,
    roots,
    selected,
    onSelect,
    contextMenuItems,
    fileIconResolver,
    idOf: idOfProp,
    resolveDroppedFiles,
    onDropFiles,
    onDropFilesAtRoot,
    stateAdapter,
    store: externalStore,
    className,
    themeVars,
    labels: labelsProp,
  }: FileTreeProps<NodeRef>,
  ref: React.ForwardedRef<FileTreeHandle<NodeRef>>
) => {
  const hostLabels = useLabels();
  /**
   * 树用的词条 = provider 那层（组合件已经用宿主的值兜过一次）再叠上自己的
   * `labels` prop。
   *
   * 过滤显式 undefined 的语义与 `FileWorkspaceLabelsProvider` 一致：
   * `Partial<T>` 允许 `{ key: undefined }`，直接展开会用 undefined 覆盖掉
   * 中文兜底、渲染出 undefined 而不是回落（见 `i18n/useLabels.tsx`）。
   */
  const labels = useMemo(
    () => ({
      ...hostLabels,
      ...Object.fromEntries(Object.entries(labelsProp ?? {}).filter(([, v]) => v !== undefined)),
    }),
    [hostLabels, labelsProp]
  );

  /** 主题变量以行内 style 挂在根元素上，契约同 `FileWorkspace`。 */
  const style = useMemo(() => themeToStyle(themeVars), [themeVars]);

  /**
   * 宿主注入的 id 函数，对外**身份必须稳定**。
   *
   * 它会进 `useMemo` / `useEffect` 的依赖：宿主若每次渲染传一个新箭头函数，
   * store 就会反复重建（树被反复重载、预览 tab 全丢）。所以用 ref 兜住
   * 「最新的值」，对外只暴露一个恒定的函数。
   */
  const idOfPropRef = useRef(idOfProp);
  idOfPropRef.current = idOfProp;
  const idOf = useCallback((ref: NodeRef) => (idOfPropRef.current ? idOfPropRef.current(ref) : String(ref)), []);

  /**
   * 传给 store 的 id 函数：**宿主没给就传 `undefined`**。
   *
   * 不能直接传上面那个兜底的 `idOf`——store 用「有没有 id 函数」判断对象型
   * ref 能不能进 intern 表（`String()` 对对象一律是 `'[object Object]'`，进了
   * 表整棵树会坍缩成一条）。所以「宿主给没给」这个信息必须原样传下去。
   *
   * 用 `idOf`（恒定身份）而不是 `idOfProp`：后者是宿主传的引用，宿主若每次
   * 渲染都传新的箭头函数，进了 store 的创建依赖就会让 store 反复重建
   * （树被反复重载，看起来闪一下）。
   */
  const storeIdOf = idOfProp ? idOf : undefined;

  /**
   * 宿主注入的持久化通道，对外**身份必须稳定**。
   *
   * 它进 store 的创建参数：宿主若每次渲染传一个新对象，store 就会反复重建
   * （树被反复重载、展开态全丢）。所以用 ref 兜住「最新的值」，对外只暴露
   * 一个恒定的代理——代理每次调用都转发给宿主当前的那个通道。
   *
   * 代理**不吞抛错**：容错是 store 那一层的职责（见 `treeStore` 的
   * `persist` / `readPersisted`），代理只做转发。
   */
  const stateAdapterRef = useRef(stateAdapter);
  stateAdapterRef.current = stateAdapter;
  const stableStateAdapter = useMemo<FileTreeStateAdapter<NodeRef>>(
    () => ({
      load: () => stateAdapterRef.current?.load() ?? null,
      save: (state) => {
        stateAdapterRef.current?.save(state);
      },
    }),
    []
  );

  // roots 常常是调用方每次渲染新建的数组字面量，直接进依赖会让 store 每次
  // 重建 → 无限重渲。用一个稳定的字符串键代替它。
  const rootsKey = roots.map((r) => idOf(r.ref)).join('\u0000');
  /**
   * 树 store：宿主注入了就用它，否则自建。
   *
   * **注入的 store 不会因为 `source` 变化而被重建**：重建等于注入没意义
   * （宿主自己 `useMemo` 出来的 store 本来就是稳定的）。要换数据源，宿主换
   * 一个 store 实例传进来。
   *
   * 自建的那份随 `source` / 根集合变化重建——数据源换了，旧树上的数据没有
   * 意义。
   *
   * **依赖数组里的 `source` / `rootsKey` 对注入路径是无效的**：`externalStore ??`
   * 会短路掉后面的 `createTreeStore(...)`，那两个依赖变了也只是重跑一次
   * `useMemo`、原样返回同一个外部 store。列在这里只是为了让「自建路径要跟着
   * 它们重建」这件事在依赖数组里看得见。
   */
  const store = useMemo(
    () =>
      externalStore ??
      createTreeStore(source, {
        roots,
        stateAdapter: stableStateAdapter,
        // intern 表的键来源。**原样透传**：store 只对「宿主传了 idOf 且 ref
        // 是对象」的场景归一——字符串 ref 按值相等，从不受伤；对象型 ref 没有
        // id 归一就会在持久化恢复时错位（反序列化副本对不上树上的实例）。
        // 传的是**恒定身份**的那份（见 `storeIdOf`），宿主换箭头函数不会让
        // store 重建。
        idOf: storeIdOf,
      }),
    [externalStore, source, rootsKey, storeIdOf]
  );
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView);

  const rootsRef = useRef(roots);
  rootsRef.current = roots;

  // store 会随 source / roots 重建，所以 handle 跟着它一起重建：宿主拿到的
  // ref 永远指向当前这棵树，不会操作到已经废弃的 store 上。
  useImperativeHandle(
    ref,
    () => ({
      reveal: (r) => store.reveal(r),
      expand: (r) => store.expand(r),
      reload: (r) => store.reload(r),
      collapse: (r) => store.collapse(r),
      select: (r) => store.select(r),
    }),
    [store]
  );

  const rootRef = useRef<HTMLDivElement>(null);

  /**
   * 「哪个 store 已经 init 完了」。
   *
   * `init` 是异步的，它在**最后**才把根写进视图。根的元数据同步（`syncRoots`）
   * 必须等它落盘之后才做，否则那次同步会被 `init` 的写入盖掉。
   *
   * 用 state 而不是 ref：init 完成要触发一次重渲，好让下面的同步 effect
   * 再跑一遍（roots 的内容可能在 init 期间就变了）。
   */
  const [initializedStore, setInitializedStore] = useState<TreeStore<NodeRef> | null>(null);

  useEffect(() => {
    // **注入的 store 由宿主负责 init 与 dispose**：包只渲染它当前的状态。
    //
    // 包替它 init 会踩到桌面的那个坑：组件每次 remount 都重新拉一遍根、重新
    // 展开一次，树看起来「闪一下」——这正是注入外部 store 要消除的东西。
    if (externalStore) return;
    let disposed = false;
    const run = async () => {
      await store.init(rootsRef.current);
      if (disposed) return;
      // 记下「这个 store 已经 init 完了」——根的元数据同步要等这一刻之后。
      setInitializedStore(store);
      // init 只负责把根的子节点取回来，不标记「展开」。根默认展开，否则首屏是一棵
      // 收起的空壳，用户得手动点开才看得到内容。加载失败的根不展开——它显示错误
      // 占位，等用户点「重试」。
      const expandable = rootsRef.current.filter((root) => !store.getView().snapshot.errors.has(root.ref));
      await Promise.all(expandable.map((root) => store.expand(root.ref)));
    };
    void run();
    return () => {
      disposed = true;
      store.dispose();
    };
  }, [store, externalStore]);

  /**
   * 根的**内容**键：身份 + 显示名 + 可达/可移除标记。
   *
   * 用它而不是 `roots` 数组本身当依赖：宿主每次渲染都新建数组字面量，直接进
   * 依赖会让下面那个 effect 每渲染跑一次。
   *
   * **不含 `statusIcon`**：它是宿主给的 React 节点，按引用比的话每次渲染都是
   * 「新节点」，等于永远判定为变了。它跟着 `unavailable` 一起被带过去
   * （状态图标与不可达标记本来就是一起变的）。
   */
  const rootsContentKey = JSON.stringify(
    roots.map((r) => [idOf(r.ref), r.name, r.meta?.unavailable === true, r.meta?.removable === true])
  );

  /**
   * 根的显示名 / 状态变了 → **只换根的壳**，不重建树。
   *
   * **为什么需要**：宿主 attach 文件夹后，根的显示名与可达状态会变，但树里的
   * 数据还是好的。重建 store 等于把整棵树重载一遍（看起来闪一下）。
   *
   * **什么时候不走这里**：
   * - 根的**身份集合**变了（增删了根）→ `rootsKey` 变了，store 随既有逻辑
   *   重建（旧根的 children 数据已经没有意义了）。
   * - 宿主注入了外部 store → 宿主自己管（包不接管外部 store 的生命周期，
   *   宿主直接调 `store.syncRoots(roots)` 即可）。
   */
  useEffect(() => {
    if (externalStore) return;
    // init 还没落盘：那时同步会被 init 的写入盖掉。等 init 完成触发的那次重渲
    // 再来（`rootsContentKey` 不变时 effect 不重跑，但 init 完成会换掉
    // `initializedStore`，从而让这个 effect 重跑一次）。
    if (initializedStore !== store) return;
    store.syncRoots(rootsRef.current);
  }, [externalStore, initializedStore, store, rootsContentKey]);

  /** key → 节点，供 Arco 的事件回调反查。 */
  const keyToNode = useMemo(() => {
    const map = new Map<string, FileTreeNode<NodeRef>>();
    const walk = (nodes: FileTreeNode<NodeRef>[]) => {
      nodes.forEach((node) => {
        map.set(idOf(node.ref), node);
        const kids = view.snapshot.children.get(node.ref);
        if (kids) walk(kids);
      });
    };
    walk(view.snapshot.roots);
    return map;
  }, [view.snapshot]);

  const treeData = useMemo(() => {
    const build = (nodes: FileTreeNode<NodeRef>[]): TreeProps['treeData'] =>
      nodes.map((node) => {
        const item: Record<string, unknown> = {
          key: idOf(node.ref),
          title: node.name,
          isLeaf: node.kind === 'file',
        };
        if (node.kind === 'dir') {
          const loaded = view.snapshot.children.get(node.ref);
          // 未加载的目录**不挂 children**：Arco 看到非叶节点又没有 children，
          // 只有配了 loadMore 才会显示可展开的箭头。
          if (loaded) item.children = build(loaded);
        }
        return item as never;
      });
    return build(view.snapshot.roots);
  }, [view.snapshot]);

  /**
   * 展开态的 key 集合（字符串）。
   *
   * 展开状态由 store 持有：断线重连、增量推送后树的状态不会跑偏。
   *
   * 加载失败的目录不进展开列表：它显示错误占位，展开箭头留着让用户重试，
   * 而不是留一个「展开着但空空如也」的节点。
   *
   * 用 **key 字符串**而不是 ref：渲染期要按 key 查（图标解析器要知道节点是不是
   * 展开的），key 是包对外的**身份契约**（`idOf`），ref 的对象身份不做保证。
   */
  const expandedKeySet = useMemo(() => {
    const set = new Set<string>();
    view.expanded.forEach((ref) => {
      if (view.snapshot.errors.has(ref)) return;
      set.add(idOf(ref));
    });
    return set;
  }, [view.expanded, view.snapshot]);

  /** Arco 的受控展开列表。 */
  const expandedKeys = useMemo(() => [...expandedKeySet], [expandedKeySet]);

  /**
   * 选中项滚进视口用的 ref 回调。
   *
   * **为什么不能只靠 effect**：Arco 的 `Tree` 是把新的 `nodeList` 写进 state
   * 才渲染节点的，而那次 `setState` 发生在 `componentDidUpdate` 里 —— DOM 因此
   * 比 props **晚一个提交**。`useEffect` 跑在那之前，于是「选中项这一帧才进
   * DOM」这件事 effect **根本看不到**（它查到的是上一版的 DOM）。
   *
   * 选中项的标题 span 一挂载就滚一次：那一刻它确实已经在 DOM 里了。
   *
   * ref 回调**身份恒定**，所以 React 只在 span 挂载 / 卸载时调它；选中项换人时
   * 旧 ref 收到 `null`、新 ref 收到元素 —— 换人也就滚一次。
   */
  const scrollSelectedIntoView = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
  }, []);

  const renderTitle = (node: { dataRef?: { key?: string; title?: string }; title?: string }) => {
    const key = String(node.dataRef?.key ?? node.title ?? '');
    const fileNode = keyToNode.get(key);
    const ref = fileNode?.ref;
    const error = ref !== undefined ? view.snapshot.errors.get(ref) : undefined;
    const meta = fileNode?.meta;
    /** 这一行是不是当前选中项（选中项的标题 span 挂载时要滚进视口）。 */
    const isSelected = activeRef !== null && key === idOf(activeRef);

    // `error` 是从 `fileNode.ref` 推出来的，所以 `fileNode` 一定存在——条件里写上
    // 它是为了让 TS 收窄出类型（原来的 `fileNode ? ... : {}` 是死代码）。
    //
    // 加载失败的目录**也能作为落点**：它仍然是一个真实的目录（用户可能是想看
    // 拖进去的文件，而不是点「重试」）。不接的话，拖到报错目录上会毫无反应，
    // 比「拖到加载失败的目录里」更难解释。
    if (fileNode && error) {
      return (
        <span
          ref={isSelected ? scrollSelectedIntoView : undefined}
          className={styles.error}
          data-tree-key={key}
          data-testid={`tree-error-${key}`}
          data-drop-target={dragOverKey === key || undefined}
          {...dropPropsFor(fileNode, key)}
        >
          <span className={styles.errorText}>{error}</span>
          <Button
            type='text'
            size='mini'
            className={styles.retry}
            onClick={(e) => {
              e.stopPropagation();
              if (ref !== undefined) void store.expand(ref);
            }}
          >
            {labels.retry}
          </Button>
        </span>
      );
    }

    const title = (
      <span
        ref={isSelected ? scrollSelectedIntoView : undefined}
        className={[styles.title, meta?.unavailable ? styles.unavailable : ''].filter(Boolean).join(' ')}
        data-tree-key={key}
        data-unavailable={meta?.unavailable || undefined}
        data-drop-target={dragOverKey === key || undefined}
        {...(fileNode ? dropPropsFor(fileNode, key) : {})}
      >
        {fileIconResolver && fileNode ? fileIconResolver(fileNode, { expanded: expandedKeySet.has(key) }) : null}
        <span className={styles.name}>{String(node.title ?? '')}</span>
        {meta?.statusIcon}
      </span>
    );

    // 右键菜单项按节点求值。空数组 = 该节点没有菜单 —— 此时不套 Dropdown，
    // 右击不弹层。
    const menuItems = fileNode && contextMenuItems ? contextMenuItems(fileNode) : [];
    if (menuItems.length === 0) return title;

    return <FileTreeContextMenu items={menuItems}>{title}</FileTreeContextMenu>;
  };

  /**
   * 当前拖拽悬停的节点 key（高亮用）。
   *
   * 只有宿主接了 `onDropFiles` 才会记录：没接时包不做任何高亮，也不额外
   * `preventDefault`。
   *
   * 注意「不额外 `preventDefault`」不等于「浏览器不会把这次拖拽当成可放置」——
   * Arco 自己的 title 级 `onDragOver` **无条件** `preventDefault`（它没有
   * `draggable` 守卫），并会加自己的 `arco-tree-node-title-gap-bottom` 高亮。
   * 那是 Arco 的既有行为，与本包接不接拖拽插槽无关。
   */
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  /**
   * 解析拖拽事件里的文件路径。
   *
   * 宿主的解析函数是这条路径上**唯一由外部提供的回调**，它可能抛（如 Electron 的
   * `File.path` 取不到、后端读文件失败）。这里 catch 住：抛了就不上报，但**不
   * 崩**——异常若逃出 React 的事件派发，会变成一条 uncaught error（在 Electron
   * renderer 里就是一次 Sentry 可见的错误），而用户只是拖了个文件。
   *
   * 与 `FileWorkspace` 里 `reveal` 失败的处理同款：包内 catch + `console.warn` +
   * 不阻断主流程。
   */
  const resolvePaths = (e: React.DragEvent): string[] => {
    if (!resolveDroppedFiles) return [];
    try {
      return resolveDroppedFiles(e) ?? [];
    } catch (error) {
      console.warn('[file-workspace] 解析拖拽文件失败，已忽略这次拖拽', error);
      return [];
    }
  };

  /**
   * 节点标题上的拖拽 props。宿主没给 `onDropFiles` 时返回空对象。
   *
   * `stopPropagation` 的作用要说清楚：**「一次拖拽只回调一次」这道防线今天主要靠
   * Arco**，不是靠包。它 title 级（`arco-tree-node-title`）的 `onDrop` **无条件**
   * `stopPropagation`（同样没有 `draggable` 守卫），而它正好是包内 `.title` span
   * 与容器 div 之间的共同祖先——所以 drop 事件根本到不了容器。
   *
   * 包自己这道 `stopPropagation` 是**冗余但无害的防御**：Arco 的结构一变（比如
   * 把 title 级 drop 挪走），它就变成承重的了。留着。
   *
   * 它只挡 drag 系事件，与点击（`onSelect`）互不影响。
   */
  const dropPropsFor = (node: FileTreeNode<NodeRef>, key: string) => {
    if (!onDropFiles) return {};
    return {
      onDragOver: (e: React.DragEvent) => {
        // 不 preventDefault 浏览器根本不会触发 drop。
        e.preventDefault();
        e.stopPropagation();
        setDragOverKey((prev) => (prev === key ? prev : key));
      },
      onDragLeave: () => setDragOverKey((prev) => (prev === key ? null : prev)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOverKey(null);
        const paths = resolvePaths(e);
        if (paths.length > 0) onDropFiles(node.ref, paths);
      },
    };
  };

  const handleSelect: TreeProps['onSelect'] = (selectedKeys) => {
    const key = selectedKeys.length > 0 ? String(selectedKeys[0]) : null;
    if (!key) return;
    const node = keyToNode.get(key);
    if (!node) return;
    store.select(node.ref);
    onSelect?.(node.ref, node);
  };

  const handleExpand: TreeProps['onExpand'] = (_expandedKeys, extra) => {
    const key = extra?.node?.props?.dataRef?.key;
    if (key === undefined) return;
    const node = keyToNode.get(String(key));
    if (!node) return;
    if (!extra?.expanded) {
      store.collapse(node.ref);
      return;
    }
    // 展开一个还没加载的目录时，Arco 会先调 loadMore —— 那里已经调过 store.expand。
    // store 的 expand 现在每次都重新拉取（刷新新鲜度），这里再调一次就是**同一刀
    // 砍两下**（两个并发请求、两次整体覆盖），所以只在子节点已就位（= loadMore
    // 没接过手）时补这一刀。
    if (view.snapshot.children.has(node.ref)) void store.expand(node.ref);
  };

  /**
   * 当前选中项：宿主给了非空 `selected` 就以宿主为准，否则以 store 里记录的为准
   * （用户刚点过的那个）。Arco 的选中态是受控的，所以这里必须始终给出值。
   */
  const activeRef = selected ?? view.selected;
  const selectedKeys = useMemo(() => (activeRef === null ? [] : [idOf(activeRef)]), [activeRef]);

  /**
   * 「可见树内容」的版本号 —— 滚动副作用的第二个依赖。
   *
   * **为什么需要它**：树的内容变了，选中项可能因此**移出了视口**（比如上方插入
   * 了一行），要再滚一次把它带回来。桌面就是靠 `[view.selected, view.treeData]`
   * 补的这一下。
   *
   * **为什么不用整个 snapshot**：snapshot 每次增量推送都换新对象，直接进依赖
   * 等于**每次增量都重滚一次**（长树上会明显卡顿）。可见节点数只在**真的
   * 多了一行 / 少了一行**时变 —— 正好是「选中项会不会移出视口」会变的时刻。
   *
   * **为什么还要带上已展开目录数**：展开一个**空目录**时可见节点数不变（里面
   * 本来就没有子节点），但展开态变了 —— 把它带上，覆盖这一种。
   *
   * **它管不了的那一半**：「选中项这一帧才进 DOM」（节点是新的，压根没有旧
   * 位置可回）由 {@link scrollSelectedIntoView} 那个 ref 回调管 —— Arco 的 DOM
   * 比 props 晚一个提交，effect 看不到那一刻。
   */
  const visibleTreeKey = useMemo(() => {
    let visible = 0;
    const walk = (nodes: TreeData | undefined, parentVisible: boolean): void => {
      if (!nodes) return;
      for (const node of nodes) {
        if (!parentVisible) continue;
        visible += 1;
        walk(node.children, expandedKeySet.has(String(node.key)));
      }
    };
    walk(treeData, true);
    return `${visible}:${expandedKeySet.size}`;
  }, [treeData, expandedKeySet]);

  // 选中项滚动进视口。树本身不滚动，是外层容器滚的。
  useEffect(() => {
    if (activeRef === null) return;
    const root = rootRef.current;
    if (!root) return;
    const key = idOf(activeRef);
    const items = root.querySelectorAll<HTMLElement>('[data-tree-key]');
    const target = Array.from(items).find((el) => el.dataset.treeKey === key);
    target?.scrollIntoView({ block: 'nearest' });
  }, [activeRef, idOf, visibleTreeKey]);

  /**
   * 容器级落点：拖到树的空白处（没落在任何节点标题上）时导入到根。
   *
   * 落在节点上时这里**收不到**——Arco 的 title 级 `onDrop` 无条件
   * `stopPropagation`，在事件到达容器之前就把它截断了（包自己那道
   * `stopPropagation` 是同向的冗余防御）。所以「一次拖拽只回调一次」成立。
   */
  const handleContainerDrop = onDropFilesAtRoot
    ? (e: React.DragEvent) => {
        e.preventDefault();
        const paths = resolvePaths(e);
        if (paths.length > 0) onDropFilesAtRoot(paths);
      }
    : undefined;

  return (
    <div
      ref={rootRef}
      className={[styles.root, className].filter(Boolean).join(' ')}
      style={style as React.CSSProperties}
      data-testid='file-tree'
      onDragOver={onDropFilesAtRoot ? (e) => e.preventDefault() : undefined}
      onDrop={handleContainerDrop}
    >
      {view.connection === 'disconnected' && (
        <div className={styles.banner} data-testid='tree-connection-banner'>
          {labels.connectionLost}
        </div>
      )}
      <Tree
        className={styles.tree}
        // 关掉 Arco 的展开动画：带动画时子节点走 AnimationNode 里的 VirtualList，
        // 那一层靠量高度决定渲染几行，在没有布局的环境（jsdom）里要等两秒才出
        // 子节点，测试极不稳定。关掉后子节点随展开态直接渲染。
        animation={false}
        treeData={treeData}
        expandedKeys={expandedKeys}
        selectedKeys={selectedKeys}
        // 点击目录标题即展开：目录未加载时 Arco 会先调 loadMore 拉子节点。
        actionOnClick={['select', 'expand']}
        loadMore={(node) => {
          const key = node.props?.dataRef?.key;
          const target = key === undefined ? undefined : keyToNode.get(String(key));
          if (!target) return Promise.resolve();
          return store.expand(target.ref);
        }}
        onSelect={handleSelect}
        onExpand={handleExpand}
        renderTitle={renderTitle as never}
      />
    </div>
  );
};

/**
 * `React.forwardRef` 把泛型签名抹平成 `ForwardRefExoticComponent`，宿主写
 * `<FileTree source={...} roots={...} />` 时 `NodeRef` 就推不出来了（一路退成
 * `unknown`）。这里把原始签名转回来，调用点保持「泛型从 props 推断」的写法不变。
 */
export const FileTree = React.forwardRef(FileTreeInner) as <NodeRef>(
  props: FileTreeProps<NodeRef> & { ref?: React.Ref<FileTreeHandle<NodeRef>> }
) => React.ReactElement;
