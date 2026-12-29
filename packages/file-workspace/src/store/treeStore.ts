/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FileTreeSource, FileTreeStateAdapter } from '../core/ports';
import type { FileSearchHit, FileTreeNode, FileTreeDelta, FileTreeRoot, FileTreeRootMeta } from '../core/types';
import {
  applyDelta,
  collectSubtreeRefs,
  migrateSubtreeRefs,
  withChildren,
  withError,
  type TreeSnapshot,
} from './treeModel';

export type TreeView<NodeRef> = {
  snapshot: TreeSnapshot<NodeRef>;
  expanded: Set<NodeRef>;
  selected: NodeRef | null;
  hits: FileSearchHit<NodeRef>[];
  searching: boolean;
  /** 增量推送通道的状态。断线时树保留已加载内容，只提示。 */
  connection: 'connected' | 'disconnected';
};

export type TreeStore<NodeRef> = {
  getView(): TreeView<NodeRef>;
  subscribe(listener: () => void): () => void;
  /** 初始化根节点 */
  init(roots: FileTreeRoot<NodeRef>[]): Promise<void>;
  /** 展开一个目录（懒加载） */
  expand(ref: NodeRef): Promise<void>;
  /**
   * 重新拉取一个目录的内容，并**整体替换**该目录已有的 children。
   *
   * 给「数据可能已经变了」的场合用：WS 重连后重新声明订阅、overflow 重扫、
   * 宿主自己知道内容过期时。**不改变展开态、不重复订阅** —— 它是「刷新数据」，
   * 不是「重新展开」。
   */
  reload: (ref: NodeRef) => Promise<void>;
  /**
   * 同步根列表的**元数据**（显示名、meta），不动已加载的 children 与展开态。
   *
   * 为什么需要：根的显示名 / 可达状态会变（attach 后 display_name 更新、
   * 后端报不可达），但树里的数据还是好的 —— 重建 store 等于把整棵树重载一遍
   * （看起来闪一下）。这个方法只换根的「壳」。
   *
   * **根的身份集合变了**（增删了根）时，宿主应该换一个 store 实例，而不是
   * 调这个 —— 旧根的 children 数据已经没有意义了。
   */
  syncRoots: (roots: FileTreeRoot<NodeRef>[]) => void;
  collapse(ref: NodeRef): void;
  select(ref: NodeRef | null): void;
  /** 搜索 */
  search(query: string): Promise<void>;
  /** 定位到某个节点：展开祖先链并选中 */
  reveal(ref: NodeRef): Promise<void>;
  /** 断开增量订阅（组件卸载时调用） */
  dispose(): void;
};

/**
 * 两份根元数据是否等价。
 *
 * `statusIcon` 按**引用**比：它是宿主给的 React 节点，同一元素换了 props
 * 就该被当成「变了」——所以不能按 `unavailable`/`removable` 那样的浅比较
 * 把它一起放过。
 */
const sameMeta = (a: FileTreeRootMeta | undefined, b: FileTreeRootMeta | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.unavailable === b.unavailable && a.removable === b.removable && a.statusIcon === b.statusIcon;
};

export const createTreeStore = <NodeRef>(
  source: FileTreeSource<NodeRef>,
  options: {
    roots: FileTreeRoot<NodeRef>[];
    stateAdapter?: FileTreeStateAdapter<NodeRef>;
    /**
     * 节点身份 → 字符串 id，**包内簿记的归一键**。默认 `String(ref)`。
     *
     * **对象型 ref 必须自己传**（与组件层的 `idOf` 同一条理由）：`String()` 对
     * `{ path }` 一律是 `'[object Object]'`，intern 表会把整棵树的记录坍缩成一条。
     * 不传时内部行为退化成「按引用同一性簿记」——等价于这张表不存在。
     */
    idOf?: (ref: NodeRef) => string;
  } = { roots: [] }
): TreeStore<NodeRef> => {
  let view: TreeView<NodeRef> = {
    snapshot: { roots: [], children: new Map(), errors: new Map(), modified: new Set() },
    expanded: new Set(),
    selected: null,
    hits: [],
    searching: false,
    connection: 'connected',
  };
  const listeners = new Set<() => void>();
  // 目录 → 解订函数。订阅随「展开」建立、随「折叠」解除，见 expand/collapse。
  const watched = new Map<NodeRef, () => void>();
  const emit = () => listeners.forEach((l) => l());

  /**
   * intern 表：`idOf(ref)` → 这个 id 的**规范实例**。
   *
   * **为什么需要它**：包内的簿记（`expanded` / `watched` 的键、`children` 的
   * 键、`===` 比较）全部按**引用同一性**工作。宿主把 ref 对象序列化持久化后，
   * `load` 返回的是**反序列化的新实例**——它和树上那个节点不是同一个对象，
   * 于是「展开着却空着」「折叠收不起来」「订阅退不掉」三件事同时发生，而且
   * 完全静默（选中高亮走 `idOf` 按值，反而是对的）。
   *
   * 这张表把「同一个 id 的 ref」收敛到**第一次见到它时**的那个实例上：所有
   * 内部簿记的**入口**先过 `canonical` 归一（见下），外部传进来的任何副本都会
   * 被换回规范实例。
   *
   * 「先到先得、不覆盖」是刻意的：有的数据源每次 `listChildren` 都返回**新
   * 实例**（夹具 `createObjectRefSource` 就是），若每次入库都覆盖，canonical
   * 会指向一个树里根本没有的实例——归一本身就成了悬空引用的制造机。规范实例
   * 只有一个出口会换人：目录改名（rename 增量的迁移会整表重建）。
   *
   * **只对对象型 ref 生效**（`canIntern`）：字符串 ref 本就按值相等，不需要
   * 归一；对象型 ref 必须有个稳定的键，而**`String()` 不是**——所有对象都是
   * `'[object Object]'`，整棵树会坍缩成一条记录。所以键来自宿主的 `idOf`，
   * 宿主不传就退回 `String()`，并且**只有 `idOf` 真的能区分节点时才归一**
   * （见 `canIntern`）。
   */
  const interns = new Map<string, NodeRef>();
  /** 宿主给的 id 函数。**对象型 ref 必须传**，见 `FileTreeProps.idOf`。 */
  const idOfProp = options.idOf;
  const idOf = (ref: NodeRef): string => (idOfProp ? idOfProp(ref) : String(ref));

  /**
   * 这个 ref 能不能进 intern 表。
   *
   * 条件：**宿主传了 `idOf`** 且 **ref 不是原始值**（字符串 ref 本就按值相等，
   * 进表没有意义，还会让「非单射 idOf」的场景无谓地坍缩）。
   *
   * `idOf` 返回常量是宿主的错误（包无从分辨），但它对字符串 ref 的场景
   * 曾经合法存在——那时包的簿记按值走，从不受伤。所以这里把它挡在门外。
   */
  const canIntern = (ref: NodeRef): boolean => idOfProp !== undefined && typeof ref !== 'string';

  /**
   * 把一个 ref 归一成「这张表里的规范实例」。
   *
   * 表里没有的（从未进过树的 ref）原样返回——它随后会被孤儿过滤清掉，或
   * 由下一次入库补进表里。
   */
  const canonical = (ref: NodeRef): NodeRef => (canIntern(ref) ? (interns.get(idOf(ref)) ?? ref) : ref);

  /**
   * 记下「这个 id 的规范实例」，**返回规范实例**（调用方后续一律用它）。
   *
   * 已存在则**不覆盖**：先到先得（见上方注释）。
   */
  const intern = (ref: NodeRef): NodeRef => {
    if (!canIntern(ref)) return ref;
    const id = idOf(ref);
    const existing = interns.get(id);
    if (existing !== undefined) return existing;
    interns.set(id, ref);
    return ref;
  };

  /**
   * 把一批 ref 收进表（根用）。返回**归一后的同一批 ref**，与表里的规范实例一致。
   *
   * 与 `canonical` 的区别：这里会**补登记**没见过的 id。
   */
  const internAll = (refs: NodeRef[]): NodeRef[] =>
    refs.map((ref) => {
      if (!canIntern(ref)) return ref;
      const id = idOf(ref);
      const existing = interns.get(id);
      if (existing !== undefined) return existing;
      interns.set(id, ref);
      return ref;
    });

  /**
   * 把一批 `listChildren` 返回的节点归一入库：ref 换成规范实例，没见过的 id
   * 顺势进表（先到先得）。节点对象是浅拷贝——原对象属于数据源，包内不持有它。
   *
   * 不可 intern 的节点**原样返回**（字符串 ref / 宿主没给 `idOf`）。
   */
  const canonicalNodes = (nodes: FileTreeNode<NodeRef>[]): FileTreeNode<NodeRef>[] =>
    nodes.map((node) => {
      if (!canIntern(node.ref)) return node;
      const seen = interns.get(idOf(node.ref));
      if (seen !== undefined) return { ...node, ref: seen };
      interns.set(idOf(node.ref), node.ref);
      return node;
    });

  /**
   * 是否已经恢复过一次持久化状态。
   *
   * **只在第一次 `init` 时恢复**：store 活过组件时（宿主注入外部 store），
   * 组件 remount 会再调一次 `init`——那时活着的展开态必须压过磁盘上的旧
   * 状态，否则「切会话不闪」就白做了。
   */
  let stateRestored = false;
  /**
   * 恢复历史状态期间抑制落盘。
   *
   * 恢复是「读」，不是「改」：刚读出来的东西原样写回去没有意义，还可能
   * 把宿主的记录改形（比如把「没存过」写成一个空记录）。
   */
  let persistSuppressed = false;

  /**
   * 把展开态与选中态交给宿主的持久化通道。
   *
   * 通道是宿主代码（localStorage / 服务端），可能抛错（配额满、隐私模式、
   * 序列化失败）。抛错只记一条 warn：持久化是锦上添花，它坏掉不该让整棵
   * 树不可用。
   */
  const persist = (expanded: Set<NodeRef>, selected: NodeRef | null): void => {
    if (persistSuppressed) return;
    const adapter = options.stateAdapter;
    if (!adapter) return;
    try {
      adapter.save({ expanded: [...expanded], selected });
    } catch (error) {
      console.warn('[file-workspace] 保存树状态失败，已忽略', error);
    }
  };

  /**
   * 读回宿主持久化的状态。读不到（没存过 / 通道抛错）都按「没有历史状态」
   * 处理——树照常可用，只是展开态从头开始。
   */
  const readPersisted = (): { expanded?: NodeRef[]; selected?: NodeRef | null } | null => {
    const adapter = options.stateAdapter;
    if (!adapter) return null;
    try {
      return adapter.load();
    } catch (error) {
      console.warn('[file-workspace] 读取树状态失败，按无历史状态继续', error);
      return null;
    }
  };

  /**
   * 从持久化记录里滤掉「父不在记录里」的展开态。
   *
   * **为什么需要**：`collapse(ref)` 只删 `ref` 自己、不递归子树（既有语义，
   * 与桌面折叠时连子目录订阅一起撤掉的做法不同，见 README）。所以
   * 「展开 a → 展开 a/b → 折叠 a」之后，记录里留下的是 `['a/b']` —— 一条
   * 「父不在、子在」的**孤儿**。
   *
   * 内存态时代这条孤儿无害（重启即消失）。持久化让它跨会话存活：恢复时若
   * 照单全收，包会去展开一个**父目录收起**的目录，并订阅它 —— 用户在树上
   * 看不见它，后端却在为它持续推送增量。静默的订阅泄漏。
   *
   * **只对路径型 ref 生效**：层级关系只有宿主知道，包内无从凭空推断。字符串
   * ref 按 `/` 分段推断即可；**对象型 ref 一律原样保留**（猜不出分隔符，
   * 误滤比漏滤更糟）。
   */
  const filterOrphanedRefs = (refs: Set<NodeRef>): Set<NodeRef> => {
    const keep = new Set<NodeRef>();
    // 「父在不在记录里」要拿**记录里的 ref 本身**去比，不是拿「ref 的父路径」
    // 去比 —— 后者恰好是恒真的（父路径总等于某个 ref 的前缀）。也不拿
    // `string` 去 `Set<NodeRef>.has()`（泛型下那是个不成立的断言）。
    const liveStrings = new Set<string>();
    refs.forEach((ref) => {
      if (typeof ref === 'string') liveStrings.add(ref);
    });
    refs.forEach((ref) => {
      if (typeof ref !== 'string') {
        // 对象型 ref：猜不出分隔符，一律保留（误滤比漏滤更糟）。
        keep.add(ref);
        return;
      }
      const cut = ref.lastIndexOf('/');
      if (cut <= 0) {
        // 顶层（没有 `/`，或以 `/` 开头）：它的父是根，根由宿主的 `roots` 管、
        // 不在展开记录里 —— 一律保留。
        keep.add(ref);
        return;
      }
      // 父在记录里 → 保留；父不在 → 孤儿，滤掉。
      if (liveStrings.has(ref.slice(0, cut))) keep.add(ref);
    });
    return keep;
  };

  const setView = (next: Partial<TreeView<NodeRef>>) => {
    // 合并出下一份 view 再落盘：存的是**变更之后**的值（刚展开的目录要在
    // 存下来的状态里），不是调用 setView 之前的旧快照。
    const merged: TreeView<NodeRef> = { ...view, ...next };
    view = merged;
    emit();
    if (next.expanded !== undefined || next.selected !== undefined) {
      persist(merged.expanded, merged.selected);
    }
  };

  const loadChildren = async (ref: NodeRef): Promise<void> => {
    // 归一：调用方给的任何副本都换回树里那个规范实例，children 的记录因此
    // 与 treeData 的取值（节点上的 ref）对得上。
    const target = intern(canonical(ref));
    try {
      const children = await source.listChildren(target);
      setView({ snapshot: withChildren(view.snapshot, target, canonicalNodes(children)) });
    } catch (error) {
      // 局部失败：只把这个目录标成错误，其余树照常。
      setView({
        snapshot: withError(view.snapshot, target, error instanceof Error ? error.message : String(error)),
      });
    }
  };

  /**
   * 订阅一个目录。已订阅则不重复订阅。
   *
   * 抽成函数而不是散在两处：改名后要**按新身份重新订阅**，那一步必须用与
   * 首次订阅完全相同的 handler 形状，否则两条订阅的回调行为会分叉。
   *
   * **不变量**：`watched` 的键恒等于「当前展开着的目录」——`subscribe` 只在
   * `expand` 里调，`unsubscribe` 只在 `collapse` / remove 的级联清理里调。
   * 所以「折叠着的目录不会被重新订阅」是结构性保证，不靠额外的判断。
   */
  const subscribe = (ref: NodeRef): void => {
    if (!source.watch || watched.has(ref)) return;
    const stop = source.watch(ref, {
      onDelta: (delta) => handleDelta(delta),
      onStatus: (status) => setView({ connection: status }),
    });
    watched.set(ref, stop);
  };

  /** 退订一个目录。没订过则什么都不做。 */
  const unsubscribe = (ref: NodeRef): void => {
    const stop = watched.get(ref);
    if (!stop) return;
    stop();
    watched.delete(ref);
  };

  /**
   * 宿主给的子树集合（`source.subtreeRefsOf`）。
   *
   * **为什么需要**：包内沿「已加载的 children」遍历 —— 中间某个目录自己没加载
   * 过的，从它出发走不到更深处已加载的记录，那些残留（展开标记、订阅、
   * children 记录）就清不掉。而层级关系只有宿主知道（`NodeRef` 对包内不透明），
   * 与 `renameRef` 同一个约束。
   *
   * **归一**：宿主返回的 ref 未必与树里那个是同一个实例（对象型 ref 尤其如
   * 此），按 id 归一后才与树里的簿记（`expanded` / 订阅表 / `children` 的键）
   * 对得上。归一**只在进过表时生效**：`canonical` 换不回从未见过面的 id（它没
   * 有规范实例可换），那种 ref 原样进入清理集合，多半落空。
   *
   * **包不校验宿主给的集合**：谓词列什么就清什么（见 README 的信任边界一节）。
   *
   * 宿主回调抛错只记一条 warn：级联清理是「尽力而为」的兜底，宿主这一侧出错
   * 不该让整棵树不可用——退化成「沿已加载路径级联」（与不实现该方法同效果）。
   */
  const collectHostSubtree = (ref: NodeRef): Set<NodeRef> => {
    const predicate = source.subtreeRefsOf;
    if (!predicate) return new Set();
    try {
      return new Set((predicate(ref) ?? []).map((r) => canonical(r)));
    } catch (error) {
      console.warn('[file-workspace] 宿主取子树失败，按已加载路径级联', error);
      return new Set();
    }
  };

  const handleDelta = (delta: FileTreeDelta<NodeRef>): void => {
    // 增量里的 ref 是宿主推来的实例，**不一定与树里那个是同一个对象**（数据源
    // 每次 listChildren 都可能造新的）。所有按引用同一性做的比较（`===`、
    // `Set.has`、`Map.get`）都要先归一，否则 remove 的级联清不掉、rename 的
    // 前缀迁移对不上。
    if (delta.type === 'remove') {
      // 级联清理：删掉一个目录时，它子树里已加载的记录与展开态都得一起清掉，
      // 否则树里留下指向已不存在节点的悬空数据。
      //
      // applyDelta 负责 children 记录（快照状态）；这里补它管不到的两件事：
      // view 状态里的展开态与选中态，以及已失效目录的订阅——目录都没了，
      // 再订着只是泄漏。
      //
      // `collectSubtreeRefs` 沿**已加载的**路径走：中间某个目录自己没加载过时，
      // 遍历到不了更深处已加载的数据，那些记录会残留。级联的边界是「已加载的
      // 那部分子树」。
      //
      // 宿主实现了 `subtreeRefsOf` 时，它知道完整层级：把「包内走不到的那部分」
      // 补进来，两边**取并集**。于是级联范围不再受「加载与否」限制。
      //
      // **宿主给的集合不被校验**：谓词多列一个 ref，那个 ref 的 children 记录、
      // 展开态与订阅会一起被清掉（实测：谓词把兄弟 `keep` 算进 `d` 的子树时，
      // 删 `d` 会让 `keep` 从树上消失）。包内**不猜** `NodeRef` 的结构，也就无从
      // 判断哪些 ref 真的是后代——信任边界由宿主负责（README 有专门一节）。
      const target = canonical(delta.ref);
      const parent = canonical(delta.parent);
      const doomed = collectSubtreeRefs(view.snapshot, target);
      // 谓词入参用**增量里的原始 ref**：那是宿主刚推来的实例，宿主自己的
      // 查找（按实例或按它自己的身份规则）一定认得（与 `renameRef` 同一条
      // 理由：入参原样交给宿主，不替它改身份）。
      const hostSubtree = collectHostSubtree(delta.ref);
      hostSubtree.forEach((ref) => doomed.add(ref));
      const expanded = new Set(view.expanded);
      doomed.forEach((ref) => {
        expanded.delete(ref);
        unsubscribe(ref);
      });
      setView({
        // children 记录也按同一个并集清：宿主列出的后代在包内没被加载过，
        // `applyDelta` 自己算不出它们，得把集合传进去。
        //
        // **增量里的 ref 要先归一**：`children` 的键是树里的规范实例，增量推来
        // 的可能是另一个实例（对象型 ref 尤其如此）。不归一的话 `applyDelta`
        // 按 ref 查 `children` 一律查不到 —— 级联清理对对象型 ref 完全失效。
        snapshot: applyDelta(view.snapshot, { ...delta, ref: target, parent }, hostSubtree),
        expanded,
        // 选中项若在被删的子树里，它已经不存在了：选中态指向悬空 ref 会让
        // 预览面板去读一个已删的文件。
        selected: view.selected !== null && doomed.has(view.selected) ? null : view.selected,
      });
      return;
    }
    if (delta.type === 'rename') {
      // 父目录没加载 → 这个节点当前不在可见的树里，整条增量无处可落
      // （与 `add` 同一个契约）。这里必须**整条忽略**：只做身份迁移不做改名，
      // 会留下「名字没改、身份变了」的半迁移状态。
      const siblings = view.snapshot.children.get(canonical(delta.parent));
      if (!siblings) return;
      // 在父的列表里按 **id** 找这个节点，拿到它自己那个实例（`matchRef`）——
      // 后面改名与身份迁移都以它为准。
      //
      // 为什么按 id 而不是 `===`：增量里的 ref 是宿主推来的实例，对象型 ref 下
      // 它几乎必然与列表里那个不是同一个对象（数据源每次 `listChildren` 都造新的），
      // 按引用比会落空 —— 改名这一步静默失败，随后的身份迁移却照常进行，结果是
      // 「ref 迁了、名字还是旧的」。`applyDelta` 与 `migrateSubtreeRefs` 比的都是
      // 列表里的实例，所以传副本会在**两边同时**落空。字符串 ref 按值相等，
      // 两种比法等价。
      //
      // 为什么不先 `canonical` 归一：归一只在「宿主给了能区分节点的 `idOf`」时才
      // 可靠，而那种情况下直接按 `idOf` 比就够了；宿主没给 `idOf` 时它退化成
      // `String()`，对对象型 ref 恒是 `'[object Object]'`——先归一会把整棵树的
      // 节点都当成同一个，比按引用还糟。
      //
      // 找不到 = 父目录已加载但列表里没有该节点，改名无处可落 → **整条忽略**：
      // 只迁身份不改名会留下一条没人引用的孤儿记录（旧键的数据在视图里消失、
      // 新键下没有任何节点指向它）。
      const oldId = idOf(delta.ref);
      const matchRef = siblings.find((node) => idOf(node.ref) === oldId)?.ref;
      if (!matchRef) return;
      // 改名的两件事要分两步：先改**名字**（节点在父目录的 children 列表里，
      // 改完要按新名字重排），再改**身份**（ref 与子树的前缀）。顺序不能反：
      // `applyDelta` 是按旧 ref 在父的列表里找节点并改名的，身份先迁走的话
      // 它就找不到那个节点了。
      //
      // **`ref` 与 `parent` 都要换成树里的实例**：`applyDelta` 先按 `delta.parent`
      // 在 `children` 里取父的列表、再按 `delta.ref` 在列表里找节点，两处都是
      // `===`。只换 `ref` 不换 `parent` 的话，`children.get(delta.parent)` 拿增量
      // 里的副本去查、查不到，整条增量直接落空——名字照样改不掉。字符串 ref
      // 按值相等，两种写法等价。
      const renamed = applyDelta(view.snapshot, { ...delta, parent: canonical(delta.parent), ref: matchRef });
      // 身份迁移需要宿主的规则：包内无法从 `name` 反推新 ref，也无法判断
      // 哪些 ref 属于该子树（与 `reveal` 同一个约束）。
      const rename = source.renameRef?.(matchRef, delta.newRef);
      if (!rename) {
        // 宿主没给迁移规则：只改名，子树保持旧前缀（已知降级，见 FileTreeSource.renameRef）。
        setView({ snapshot: renamed });
        return;
      }
      const migrated = migrateSubtreeRefs(renamed, view.expanded, matchRef, delta.newRef, rename);
      // intern 表跟着迁移：子树里每条记录的规范实例都要换到新身份上。不迁的话
      // 后续任何按 id 的归一都还指向已经不存在的旧身份，改名后的子树在
      // 「按 id 记账」的簿记里会全部错位。
      if (idOfProp) {
        const rebuilt = new Map<string, NodeRef>();
        interns.forEach((instance) => {
          const next = migrated.mapRef(instance);
          rebuilt.set(idOf(next), next);
        });
        interns.clear();
        rebuilt.forEach((instance, id) => interns.set(id, instance));
      }
      // 目录订阅要**真正切到新身份**：只把本地表的键换掉是不够的——
      // 按路径订阅的后端（桌面就是 `fs/subscribe { targets }`）在目录改名后
      // 旧路径的订阅已经失效，不重新订阅的话改名后的子树收不到增量，树会陈旧。
      //
      // 子树内每个已订阅目录都要「退订旧的 + 按新 ref 重新订阅」。折叠着的
      // 目录本来就没订阅，不该因为改名被订上——重订的范围由展开态决定。
      const resubcribe: NodeRef[] = [];
      watched.forEach((_stop, ref) => {
        const next = migrated.mapRef(ref);
        if (next === ref) return; // 不在改名的子树里，订阅不动
        unsubscribe(ref);
        resubcribe.push(next);
      });
      setView({
        snapshot: migrated.snapshot,
        expanded: migrated.expanded,
        // 选中项若在改名的子树里，它的新身份也要跟上，否则选中态指向已不存在的节点。
        selected: view.selected === null ? null : migrated.mapRef(view.selected),
      });
      resubcribe.forEach((ref) => subscribe(ref));
      return;
    }
    if (delta.type === 'add') {
      // `add` 的落点是父节点的 children 列表，节点自己的 ref 是宿主给的实例。
      // 归一入库：新 id 进表、已有 id 换回规范实例——落库的节点与 intern 表从此
      // 指向同一个对象。父未加载时 applyDelta 照旧忽略整条增量。
      const parent = intern(canonical(delta.parent));
      const node = internAll([delta.node.ref])[0];
      setView({
        snapshot: applyDelta(view.snapshot, { ...delta, parent, node: { ...delta.node, ref: node } }),
      });
      return;
    }
    if (delta.type === 'modified') {
      // `modified` 只进不出，包内唯一的写入点就是这里——归一放在入口处，
      // 否则宿主推来的副本会直接成为集合成员。
      const modified = new Set(view.snapshot.modified);
      modified.add(intern(canonical(delta.ref)));
      setView({ snapshot: { ...view.snapshot, modified } });
      return;
    }
    setView({ snapshot: applyDelta(view.snapshot, delta) });
  };

  const expand = async (ref: NodeRef): Promise<void> => {
    // 归一：宿主传进来的可能是反序列化副本（持久化恢复）、也可能是宿主自己
    // 构造的新实例。换回树里那个规范实例之后，展开态、订阅、children 记录
    // 三处才对得上。
    const target = intern(canonical(ref));
    const expanded = new Set(view.expanded);
    // 按 id 把**调用方传进来的那个副本**换掉：恢复路径上 'a/b' 在 'a' 加载完
    // 之前无表可查，只能以副本身份先落集合；等它 resolve 出规范实例时，这里把
    // 副本删掉——**展开态里同一个 id 只存一份，且存的是规范实例**。
    // 不按 id 删字符串 ref（它们没有副本问题），对象型且未归一时才需要。
    if (idOfProp && ref !== target) {
      const refId = idOf(ref);
      expanded.forEach((existing) => {
        if (idOf(existing) === refId) expanded.delete(existing);
      });
    }
    expanded.add(target);
    setView({ expanded });
    // 订阅这个目录（还没订阅过才订）。折叠时会退订。
    //
    // 顺序：**先订阅、后加载**。包能保证的只有「订阅先于 listChildren 请求
    // 发出」这一条 —— 订阅建立之后到达的增量都能通过推送送到包。反过来
    // （先加载、后订阅）会确定地丢一段：订阅建立之前的变更既没被推送送到，
    // 也不确定在不在服务端快照里。
    //
    // **不要以为窗口内的增量会被应用**：订阅建立与 listChildren 返回之间
    // 到达的增量**送到了包**，但此刻该目录的 children 还没加载、落点还不
    // 存在，`applyDelta` 的 add/rename 分支会忽略它们（随后 listChildren
    // 的结果整体覆盖该目录）；remove 分支则仍会执行级联清理。真正兜底的
    // 是「订阅先于请求发出」这个时序，不是「applyDelta 应用了它」。
    subscribe(target);
    // **每次展开都重新拉一次子节点**（`loadChildren` 走 `withChildren` 整体
    // 覆盖，正好完成刷新）。
    //
    // 为什么不在「已加载过」时跳过：订阅窗口内、以及折叠期间到达的增量
    // 只有一部分会落到 children 上（父未加载时 add/rename 直接被忽略）。
    // 跳过加载会让重新展开的目录停留在**陈旧内容**上，且没有任何提示。
    // 重新拉取的代价是一次 listChildren——桌面端本来就是「每次订阅都下发
    // 全量快照」，这里与之对齐。
    await loadChildren(target);
  };

  /**
   * 重新拉取一个目录的内容。
   *
   * **复用 `loadChildren`**：它已经是「拉 + `withChildren` 整体替换」的语义，
   * 失败时也走 `withError`（把该目录标成 error）——那正是「重连后重拉失败」
   * 该有的表现。
   *
   * 与 `expand` 的区别：它**不碰展开态、不碰订阅**。它是「刷新数据」，不是
   * 「重新展开」——宿主要的是「这个目录的内容可能过期了，重新取一次」。
   */
  const reload = async (ref: NodeRef): Promise<void> => {
    await loadChildren(ref);
  };

  /**
   * 宿主给过的**最新的**根元数据（按根 id 记）。
   *
   * **为什么要有这张表**：`init` 是异步的，它在**最后**才把根写进视图。宿主
   * 若在 `init` 落盘前调了 `syncRoots`（新名字 / 新状态），那次同步会被
   * `init` 的写入盖掉。`init` 写根时改从这张表取元数据，同步结果就保住了。
   */
  const latestRootMeta = new Map<string, { name: string; meta?: FileTreeRootMeta }>();

  /**
   * 同步根的「壳」：显示名与 meta，**不动**已加载的 children 与展开态。
   *
   * **为什么需要**：根的显示名 / 可达状态会变（attach 后 display_name 更新、
   * 后端报不可达），但树里的数据还是好的。重建 store 等于把整棵树重载一遍
   * （看起来闪一下）——这个方法只换根的壳。
   *
   * **身份变了就换 store**：根的**身份集合**变了（增删了根）时，旧根的
   * children 数据已经没有意义了，宿主应该换一个 store 实例。这个方法在那种
   * 情况下只会把新根挂成「未加载」（`childrenLoaded: false`），不会去猜它
   * 的内容。
   *
   * **幂等**：没有实质变化时**不写视图**——写视图会通知订阅者、触发一次
   * 重渲，宿主每次渲染都调一次的话就成了死循环。
   */
  const syncRoots = (roots: FileTreeRoot<NodeRef>[]): void => {
    // 先记住最新的元数据：`init` 落盘时要用它，别让异步的 init 覆盖掉这次同步。
    roots.forEach((root) => {
      latestRootMeta.set(idOf(root.ref), { name: root.name, meta: root.meta });
    });
    const byId = new Map<string, FileTreeNode<NodeRef>>();
    view.snapshot.roots.forEach((node) => byId.set(idOf(node.ref), node));
    const nextRoots = roots.map((root) => {
      const existing = byId.get(idOf(root.ref));
      if (existing) {
        // 保留既有节点的其余字段（kind / childrenLoaded / 身份实例），只换壳。
        return { ...existing, name: root.name, meta: root.meta };
      }
      // 新根：没有 children 可言，按「未加载」挂上。
      return {
        ref: intern(root.ref),
        name: root.name,
        kind: 'dir' as const,
        childrenLoaded: false,
        meta: root.meta,
      };
    });
    const prevRoots = view.snapshot.roots;
    const unchanged =
      prevRoots.length === nextRoots.length &&
      nextRoots.every((node, index) => {
        const prev = prevRoots[index];
        return (
          prev !== undefined &&
          idOf(prev.ref) === idOf(node.ref) &&
          prev.name === node.name &&
          sameMeta(prev.meta, node.meta)
        );
      });
    if (unchanged) return;
    setView({ snapshot: { ...view.snapshot, roots: nextRoots } });
  };

  return {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async init(roots) {
      const rootNodes: FileTreeNode<NodeRef>[] = [];
      // 先在局部快照里把 roots 与它们的子节点都攒齐，最后一次性写进视图。
      //
      // 为什么不分两步写：如果先写 children 再写 roots，中间态就是「子节点已经
      // 进了 children、roots 还是空的」——collectRefs 是从 roots 深度优先遍历的，
      // 那种状态下它收集不到任何节点。反过来先写 roots 再写 children 也不行：
      // 消费方（Arco 的 Tree）第一次看到根节点时它还没有 children，会把根节点
      // 渲染成收起的，此后子节点到达也不会自动展开。一次性落快照两种问题都没有。
      let snapshot = view.snapshot;
      for (const root of roots) {
        // 根是 intern 表的**第一个成员**：它必须先于恢复的展开态进表，否则
        // 恢复路径拿到的反序列化根 ref 换不回树里那个实例。
        const ref = intern(root.ref);
        try {
          const children = await source.listChildren(ref);
          snapshot = withChildren(snapshot, ref, canonicalNodes(children));
        } catch (error) {
          // 局部失败：只把这个根标成错误，其余根照常挂上。
          snapshot = withError(snapshot, ref, error instanceof Error ? error.message : String(error));
        }
        // 根的显示名与 meta 取**最新**的那份（`syncRoots` 记下的）——`init`
        // 是异步的，落盘在最后一步，宿主在它之前同步过的结果不能被盖掉。
        const known = latestRootMeta.get(idOf(ref));
        rootNodes.push({
          ref,
          name: known?.name ?? root.name,
          kind: 'dir',
          // 加载失败的那个根没有子节点可言，保持「未取回」；失败详情由 errors 表达。
          childrenLoaded: !snapshot.errors.has(ref),
          meta: known ? known.meta : root.meta,
        });
      }
      setView({ snapshot: { ...snapshot, roots: rootNodes } });
      // 这里**不订阅**：订阅是「展开」的属性，由 expand 统一处理（根默认展开，
      // 消费方在 init 之后就会对根调 expand，订阅随那一刻建立）。

      // 恢复宿主持久化的展开态/选中态。
      //
      // **只在第一次 init 时恢复**：store 活过组件时（宿主注入外部 store），
      // 组件 remount 会再调一次 init —— 那时活着的状态必须压过磁盘上的旧
      // 快照，否则「切会话不闪」就白做了。
      if (stateRestored) return;
      stateRestored = true;
      const persisted = readPersisted();
      if (!persisted) return;

      // 恢复期间的写盘是「把刚读出来的东西原样写回去」，没有意义，还可能把
      // 宿主的记录改形（比如把「没存过」写成一条空记录）。压掉它。
      persistSuppressed = true;
      try {
        // **先归一再过滤**：宿主存的可能是序列化过的副本（JSON 往返之后就是
        // 全新实例），先换成树里的规范实例，孤儿过滤才有意义。
        const restored = filterOrphanedRefs(
          new Set<NodeRef>([...(persisted.expanded ?? [])].map((ref) => canonical(ref)))
        );
        setView({
          expanded: restored,
          // 选中态同样归一（树的高亮按 idOf 走值，但 store 里的选中态要与
          // remove/rename 的 `===` 比较对得上）。
          selected: persisted.selected == null ? null : canonical(persisted.selected),
        });
        // 恢复出来的展开目录要把子节点取回来：子节点是懒加载的，不取回来的话
        // 它在树上是个「展开着却空着」的目录。
        //
        // **串行展开**（而不是 `Promise.all`）：串行的顺序是「订 a → 加载 a →
        // 订 a/b → 加载 a/b」，与用户手动逐个点开目录完全一致；并行会把所有
        // 订阅一次性打完再去加载，子目录抢在父目录加载完成之前就被订上。
        // 代价是恢复期间首屏稍慢——展开态已经先落盘了，树会立刻按上次的样子
        // 渲染，只是子节点逐个补齐。
        //
        // **把原始 ref 原样交给 expand**，不要在这里先 canonical：`restored`
        // 里的对象 ref 此刻可能还**没进 intern 表**（比如 'a/b' —— 它要等 'a'
        // 加载完才见得到），先归一也只能得到反序列化副本。expand 内部会先删掉
        // 这个副本、再 add resolve 出来的规范实例，展开态里不会留下两份。
        for (const ref of restored) {
          await expand(ref);
        }
      } finally {
        persistSuppressed = false;
      }
    },
    expand,
    reload,
    syncRoots,
    collapse(ref) {
      // 归一：折叠时 `expanded.delete` / `watched.get` 都按引用同一性命中，
      // 反序列化副本打不中就是「永远收不起来 + 订阅泄漏」。
      const target = canonical(ref);
      const expanded = new Set(view.expanded);
      expanded.delete(target);
      setView({ expanded });
      unsubscribe(target);
    },
    select(ref) {
      // `selected` 参与 remove / rename 的 `===` 比较（doomed.has(view.selected)），
      // 同样要归一。
      setView({ selected: ref === null ? null : canonical(ref) });
    },
    async search(query) {
      if (!source.search) {
        setView({ hits: [], searching: false });
        return;
      }
      setView({ searching: true });
      const hits = await source.search(
        query,
        options.roots.map((root) => root.ref)
      );
      setView({ hits, searching: false });
    },
    async reveal(ref) {
      // 宿主给出祖先链（根在前），包内据此逐级展开，再选中目标节点。
      // `NodeRef` 对包内不透明，层级关系只能由宿主提供。
      const ancestors = await source.reveal(ref);
      for (const ancestor of ancestors) {
        await expand(ancestor);
      }
      setView({ selected: canonical(ref) });
    },
    dispose() {
      watched.forEach((stop) => stop());
      watched.clear();
    },
  };
};
