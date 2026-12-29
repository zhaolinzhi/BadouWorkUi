import { describe, expect, it, vi } from 'vitest';
import type { FileTreeSource } from '../core/ports';
import type { FileTreeDelta } from '../core/types';
import {
  createMemoryDeltaSource,
  createMemorySource,
  createObjectRefSource,
  type MemoryTree,
} from '../testing/createMemorySource';
import { collectRefs } from './treeModel';
import { createTreeStore } from './treeStore';

const tree = {
  'README.md': { kind: 'file' as const },
  'src/index.ts': { kind: 'file' as const },
};

/** 无名根：用例只关心子节点与失败隔离，根标题为空不影响断言。 */
const ROOTS = [{ ref: '', name: '' }];
const ROOT_OPTIONS = { roots: ROOTS };
const ROOTS_BAD = [
  { ref: '', name: '' },
  { ref: 'bad', name: '' },
];

/**
 * 宿主侧的身份迁移规则：只换「位于该目录子树内」的 ref，其余原样返回。
 *
 * 哪些 ref 属于子树由宿主判定——包内不认识 NodeRef 的结构，只能透传。
 */
const hostRename =
  (oldRef: string, newRef: string) =>
  (ref: string): string => {
    if (ref === oldRef) return newRef;
    if (!ref.startsWith(`${oldRef}/`)) return ref;
    return `${newRef}${ref.slice(oldRef.length)}`;
  };

// ---------- 对象型 ref × 持久化的夹具（提到模块作用域，避免每次重建） ----------

const objectTree = {
  a: { kind: 'dir' as const },
  'a/b': { kind: 'dir' as const },
  'a/b/c.ts': { kind: 'file' as const },
};

/** 宿主给对象型 ref 的 id 函数（不传的话 intern 表不启用，见 canIntern）。 */
const objIdOf = (ref: { path: string }): string => ref.path;

/**
 * 对象型 ref 版的 {@link hostRename}：只换该子树内的 ref，子树外原样返回。
 *
 * 与字符串版同一条契约（「哪些 ref 属于子树」由宿主判定），只是身份是 `{ path }`。
 */
const objectHostRename: NonNullable<FileTreeSource<{ path: string }>['renameRef']> = (oldRef, newRef) => (ref) => {
  if (ref === oldRef) return newRef;
  if (!ref.path.startsWith(`${oldRef.path}/`)) return ref;
  return { path: `${newRef.path}${ref.path.slice(oldRef.path.length)}` };
};

/** JSON 往返的持久化通道：save 深拷、load 再深拷 —— 每次 load 都是新实例。 */
const jsonAdapter = (initial?: { expanded: { path: string }[]; selected: null }) => {
  type State = { expanded?: { path: string }[]; selected?: { path: string } | null } | null;
  let stored: State = initial ?? null;
  return {
    adapter: {
      load: (): State => stored,
      save: (s: { expanded: { path: string }[]; selected: { path: string } | null }) => {
        stored = JSON.parse(JSON.stringify(s));
      },
    },
    read: (): State => stored,
  };
};

/** 订阅记录：watch 收到的 ref 与它的 path，用于断言「订阅建立在哪个实例上」。 */
const tracedWatch = (source: ReturnType<typeof createObjectRefSource>) => {
  const subscribed: { path: string }[] = [];
  const stopped: string[] = [];
  const watch = source.watch;
  const wrapped = {
    ...source,
    watch: (ref: { path: string }, handlers: Parameters<NonNullable<typeof watch>>[1]) => {
      subscribed.push(ref);
      const stop = watch?.(ref, handlers) ?? (() => {});
      return () => {
        stopped.push(ref.path);
        stop();
      };
    },
  };
  return { wrapped, subscribed, stopped };
};

describe('树状态', () => {
  it('初始化时载入根节点与子节点', async () => {
    const store = createTreeStore(createMemorySource({ tree }), ROOT_OPTIONS);
    await store.init(ROOTS);
    const view = store.getView();
    expect(view.snapshot.roots).toHaveLength(1);
    expect(view.snapshot.children.get('')).toHaveLength(2);
  });

  it('展开目录时懒加载子节点', async () => {
    const source = createMemorySource({ tree });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('src');
    expect(store.getView().snapshot.children.get('src')).toHaveLength(1);
  });

  it('init 完成后 roots 与子节点同时可见，collectRefs 收得到根下的节点', async () => {
    const store = createTreeStore(createMemorySource({ tree }), ROOT_OPTIONS);
    const pending = store.init(ROOTS);
    // init 期间不发布半成品快照：要么 roots 还没落（还没加载完），
    // 要么 roots 与它的子节点一起落。绝不会出现「子节点已在 children、
    // roots 还是空的」这种 collectRefs 收不到节点的中间态。
    expect(store.getView().snapshot.roots).toHaveLength(0);
    await pending;
    const snapshot = store.getView().snapshot;
    expect(snapshot.roots).toHaveLength(1);
    expect(snapshot.children.get('')).toHaveLength(2);
    expect([...collectRefs(snapshot)]).toEqual(['', 'src', 'README.md']);
  });

  it('展开已加载过的目录时会重新拉一次（刷新折叠期间的增量）', async () => {
    // 曾经的语义是「已加载过就不重复请求」。现在**每次展开都重新拉**：
    // 折叠期间到达的增量只有一部分会落到 children 上（父未加载时 add 被忽略），
    // 不重新拉取的话重新展开的目录停在陈旧内容上，且没有任何提示。
    // 对齐桌面「每次订阅都下发全量快照」的语义。
    const source = createMemorySource({ tree });
    const spy = vi.spyOn(source, 'listChildren');
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('');
    const before = spy.mock.calls.length;
    await store.expand('');
    expect(spy.mock.calls.length).toBe(before + 1);
  });

  it('一个目录加载失败不影响其它目录', async () => {
    const source = createMemorySource({ tree, failPaths: ['src'] });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('src');
    const view = store.getView();
    expect(view.snapshot.errors.get('src')).toContain('EACCES');
    expect(view.snapshot.children.get('')).toHaveLength(2);
  });

  it('初始化时某个根加载失败不影响其它根', async () => {
    const source = createMemorySource({ tree, failPaths: ['bad'] });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS_BAD);
    const view = store.getView();
    expect(view.snapshot.errors.get('bad')).toContain('EACCES');
    expect(view.snapshot.children.get('')).toHaveLength(2);
    expect(view.snapshot.roots).toHaveLength(2);
  });

  it('搜索命中写入 hits 并结束搜索态', async () => {
    const store = createTreeStore(createMemorySource({ tree }), ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.search('index');
    const view = store.getView();
    expect(view.searching).toBe(false);
    expect(view.hits).toHaveLength(1);
  });

  it('不提供 search 时搜索结果为空', async () => {
    const source = createMemorySource({ tree });
    const store = createTreeStore({ ...source, search: undefined }, ROOT_OPTIONS);
    await store.search('index');
    expect(store.getView().hits).toEqual([]);
  });

  it('断线时状态变为 disconnected 且已加载的树保留', async () => {
    const source = createMemoryDeltaSource({ tree });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    // 展开一个目录才会建立订阅（新的 watch 语义：订阅随展开建立）。
    await store.expand('');
    source.setStatus('disconnected');
    const view = store.getView();
    expect(view.connection).toBe('disconnected');
    expect(view.snapshot.children.get('')).toHaveLength(2);
  });

  it('reveal 按宿主给的祖先链逐级展开并选中目标', async () => {
    const nested = {
      a: { kind: 'dir' as const },
      'a/b': { kind: 'dir' as const },
      'a/b/c.txt': { kind: 'file' as const },
    };
    const base = createMemorySource({ tree: nested });
    // 层级关系只有宿主知道：reveal 返回「根在前」的祖先链。
    const source = { ...base, reveal: async () => ['a', 'a/b'] };
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.reveal('a/b/c.txt');
    const view = store.getView();
    expect(view.expanded.has('a')).toBe(true);
    expect(view.expanded.has('a/b')).toBe(true);
    expect(view.snapshot.children.get('a/b')).toHaveLength(1);
    expect(view.selected).toBe('a/b/c.txt');
  });

  it('重新展开已缓存的目录会拿到折叠期间的增量（不再陈旧）', async () => {
    // 内存数据源在创建时捕获 `tree` 对象，所以这里**直接改那个对象**——
    // 模拟「折叠期间数据源里多了一个文件」。
    const tree: Record<string, { kind: 'file' | 'dir' }> = {
      a: { kind: 'dir' },
      'a/old.ts': { kind: 'file' },
    };
    const source = createMemoryDeltaSource({ tree });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('a');
    expect(
      store
        .getView()
        .snapshot.children.get('a')
        ?.map((n) => n.name)
    ).toEqual(['old.ts']);
    store.collapse('a');
    // 折叠期间外部新增了一个文件（订阅已随折叠退订，推送此刻送不到包——
    // 它只存在于数据源里）。
    tree['a/new.ts'] = { kind: 'file' };
    await store.expand('a');
    // 重新展开必须重新拉取：不拉的话目录停在陈旧内容上，且没有任何提示。
    expect(
      store
        .getView()
        .snapshot.children.get('a')
        ?.map((n) => n.name)
    ).toContain('new.ts');
  });

  it('快照引用稳定：未变更时 getView 返回同一引用', async () => {
    const store = createTreeStore(createMemorySource({ tree }), ROOT_OPTIONS);
    await store.init(ROOTS);
    const before = store.getView();
    expect(store.getView()).toBe(before);
    store.select('README.md');
    const after = store.getView();
    expect(after).not.toBe(before);
    expect(store.getView()).toBe(after);
  });
});

describe('按目录订阅', () => {
  it('展开目录时订阅它，折叠时退订', async () => {
    const watch = vi.fn(() => () => {});
    const source = {
      listChildren: async (ref: string) => (ref === '' ? [{ ref: 'sub', name: 'sub', kind: 'dir' as const }] : []),
      reveal: async () => [],
      watch,
    };
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    expect(watch).not.toHaveBeenCalled();
    await store.expand('sub');
    expect(watch).toHaveBeenCalledWith('sub', expect.anything());
  });

  it('折叠目录时退订', async () => {
    const stop = vi.fn(() => {});
    const watch = vi.fn(() => stop);
    const source = {
      listChildren: async (ref: string) => (ref === '' ? [{ ref: 'sub', name: 'sub', kind: 'dir' as const }] : []),
      reveal: async () => [],
      watch,
    };
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('sub');
    store.collapse('sub');
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('同一个目录展开两次只订阅一次', async () => {
    const watch = vi.fn(() => () => {});
    const source = {
      listChildren: async (ref: string) => (ref === '' ? [{ ref: 'sub', name: 'sub', kind: 'dir' as const }] : []),
      reveal: async () => [],
      watch,
    };
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('sub');
    await store.expand('sub');
    expect(watch).toHaveBeenCalledTimes(1);
  });
});

describe('remove 的级联清理', () => {
  it('父节点收到 remove 后，子树的已加载 children、展开态与订阅一起清掉', async () => {
    const source = createMemoryDeltaSource({
      tree: {
        a: { kind: 'dir' },
        'a/b': { kind: 'dir' },
        'a/b/c.ts': { kind: 'file' },
        'keep.md': { kind: 'file' },
      },
    });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('a');
    await store.expand('a/b');
    expect(store.getView().snapshot.children.get('a/b')).toHaveLength(1);
    expect(store.getView().expanded.has('a/b')).toBe(true);

    source.push({ type: 'remove', parent: 'a', ref: 'a/b' });
    const view = store.getView();
    expect(view.snapshot.children.has('a/b')).toBe(false);
    expect(view.snapshot.children.has('a/b/c.ts')).toBe(false);
    expect(view.snapshot.children.get('a')).toHaveLength(0);
    // 展开态也是 view 状态的一部分：子树没了，展开记录不能残留。
    expect(view.expanded.has('a/b')).toBe(false);
    expect(view.expanded.has('a')).toBe(true);
  });

  it('被删节点正被选中时，选中态清空', async () => {
    const source = createMemoryDeltaSource({
      tree: { a: { kind: 'dir' }, 'a/b.ts': { kind: 'file' } },
    });
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    await store.expand('a');
    store.select('a/b.ts');

    source.push({ type: 'remove', parent: 'a', ref: 'a/b.ts' });
    // 选中态指向已删文件的话，预览面板会去读一个不存在的文件。
    expect(store.getView().selected).toBeNull();
  });
});

describe('宿主提供的子树谓词', () => {
  /**
   * 一棵「中间目录加载失败、更深处却加载了」的树。
   *
   * 包内沿**已加载的路径**走：`d` 加载了、`d/mid` 没加载成功，从 `d` 出发就
   * 走不到 `d/mid/deep` —— 那一段的残留（展开标记、订阅、children 记录）
   * 正是这个能力要解决的。宿主知道层级关系，能把它列出来。
   */
  const brokenMiddleTree = {
    tree: { 'd/mid/deep/x.ts': { kind: 'file' as const } },
    failPaths: ['d/mid'],
  };

  /** 恢复出来的展开态：三个目录都在记录里（孤儿过滤因此放行）。 */
  const restoredExpanded = ['d', 'd/mid', 'd/mid/deep'];

  it('宿主给出子树谓词时，remove 会清掉它列出的后代', async () => {
    const stopped: string[] = [];
    const base = createMemoryDeltaSource(brokenMiddleTree);
    const source = {
      ...base,
      watch: (ref: string, handlers: Parameters<typeof base.watch>[1]) => {
        const stop = base.watch(ref, handlers);
        return () => {
          stopped.push(ref);
          stop();
        };
      },
      // 宿主知道完整的层级：`d/mid/deep` 是 `d` 的后代，哪怕它自己没加载过。
      subtreeRefsOf: (ref: string) => (ref === 'd' ? ['d', 'd/mid', 'd/mid/deep'] : []),
    };
    const store = createTreeStore(source, {
      roots: [{ ref: '', name: '' }],
      stateAdapter: { load: () => ({ expanded: restoredExpanded, selected: null }), save: () => {} },
    });
    await store.init([{ ref: '', name: '' }]);
    // 前提：中间目录没加载成功，更深处却加载了。
    expect(store.getView().snapshot.children.has('d/mid')).toBe(false);
    expect(store.getView().snapshot.children.has('d/mid/deep')).toBe(true);
    expect(store.getView().expanded.has('d/mid/deep')).toBe(true);

    source.push({ type: 'remove', parent: '', ref: 'd' });

    const view = store.getView();
    // 谓词列出的后代：展开态清掉、订阅退掉、children 记录清掉。
    expect(view.expanded.has('d/mid/deep')).toBe(false);
    expect(view.snapshot.children.has('d/mid/deep')).toBe(false);
    expect(stopped).toContain('d/mid/deep');
  });

  it('与 renameRef 不冲突：改名管身份迁移，删除管状态清理', async () => {
    // 两个宿主回调方向相反：renameRef 把子树迁到新身份，subtreeRefsOf 把
    // 子树清干净。它们互不干扰——改名后谓词照样按新身份工作。
    const base = createMemoryDeltaSource({
      tree: {
        'old/mid': { kind: 'dir' },
        'old/mid/deep': { kind: 'dir' },
        'old/mid/deep/x.ts': { kind: 'file' },
      },
      // 中间目录加载失败：包内沿已加载路径从 'old/mid' 走不到 'old/mid/deep'。
      failPaths: ['old/mid'],
    });
    const source = {
      ...base,
      renameRef: hostRename,
      // 谓词按「自己那套身份规则」给子树：改名后旧名字不再匹配，新名字才匹配。
      subtreeRefsOf: (ref: string) => {
        if (ref === 'old/mid') return ['old/mid', 'old/mid/deep', 'old/mid/deep/x.ts'];
        if (ref === 'old/renamed') return ['old/renamed', 'old/renamed/deep', 'old/renamed/deep/x.ts'];
        return [];
      },
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    // 直接展开更深处：中间目录没加载过，包内沿已加载路径走不到它。
    await store.expand('old/mid/deep');
    expect(store.getView().expanded.has('old/mid/deep')).toBe(true);

    // 改名：子树迁到新身份，展开态跟着迁。
    source.push({ type: 'rename', parent: 'old', ref: 'old/mid', name: 'renamed', newRef: 'old/renamed' });
    expect(store.getView().expanded.has('old/renamed/deep')).toBe(true);
    expect(store.getView().expanded.has('old/mid/deep')).toBe(false);

    // 删除：谓词按**新身份**给出子树，残留一样清得掉。
    source.push({ type: 'remove', parent: 'old', ref: 'old/renamed' });
    expect(store.getView().expanded.has('old/renamed/deep')).toBe(false);
    expect(store.getView().snapshot.children.has('old/renamed/deep')).toBe(false);
  });

  it('宿主不给子树谓词时，级联只沿已加载的路径走（已知边界）', async () => {
    const base = createMemoryDeltaSource(brokenMiddleTree);
    const store = createTreeStore(base, {
      roots: [{ ref: '', name: '' }],
      stateAdapter: { load: () => ({ expanded: restoredExpanded, selected: null }), save: () => {} },
    });
    await store.init([{ ref: '', name: '' }]);

    base.push({ type: 'remove', parent: '', ref: 'd' });

    const view = store.getView();
    // 没有谓词时，包里走不到的那一段会残留 —— 这正是 `subtreeRefsOf` 的用武之地。
    expect(view.expanded.has('d/mid/deep')).toBe(true);
    expect(view.snapshot.children.has('d/mid/deep')).toBe(true);
  });

  it('【守卫】谓词多列一个兄弟目录时，那个兄弟会被一起清掉（包不校验）', async () => {
    // 这条测试钉的是**当前的真实行为**，不是期望值。
    //
    // 包的信任边界：宿主给的子树集合**不被校验**——多列一个 ref，那个 ref 的
    // children 记录、展开态与订阅会一起被清掉。包里没有交集校验、没有前缀校验
    // （包内不认识 `NodeRef` 的结构，无从判断哪些 ref 真的是后代）。
    //
    // 宿主若改成「只接受包内已知的 ref ∪ 以 delta.ref 为前缀的 ref」，这条测试
    // 会**红**——那时请先更新 README 的「信任边界」一节，并同步更新这条测试。
    // 反过来，若将来有人给包加上了校验，这条测试会提醒他「这是文档过的行为」。
    const stopped: string[] = [];
    const base = createMemoryDeltaSource({
      tree: {
        d: { kind: 'dir' },
        'd/inner.ts': { kind: 'file' },
        keep: { kind: 'dir' },
        'keep/y.ts': { kind: 'file' },
      },
    });
    const source = {
      ...base,
      watch: (ref: string, handlers: Parameters<typeof base.watch>[1]) => {
        const stop = base.watch(ref, handlers);
        return () => {
          stopped.push(ref);
          stop();
        };
      },
      // 谓词**多列了兄弟 `keep`**：它不是 `d` 的后代，但被算进了 `d` 的子树。
      subtreeRefsOf: (ref: string) => (ref === 'd' ? ['d', 'd/inner.ts', 'keep'] : []),
    };
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }] });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('d');
    await store.expand('keep');
    // 前提：兄弟目录健康地挂在树上、展开着、订着。
    expect(store.getView().expanded.has('keep')).toBe(true);
    expect(store.getView().snapshot.children.get('')).toHaveLength(2);

    source.push({ type: 'remove', parent: '', ref: 'd' });

    const view = store.getView();
    // 兄弟 `keep` 被一起清掉了：children 记录没了、展开态没了、订阅退了、
    // 它自己从根的 children 列表里被摘掉（**从树上消失**）。
    expect(view.snapshot.children.has('keep')).toBe(false);
    expect(view.expanded.has('keep')).toBe(false);
    expect(stopped).toContain('keep');
    // 根的 children 列表里 `keep` 也没了（`d` 本身当然也没了）。
    expect(view.snapshot.children.get('')).toHaveLength(0);
  });

  it('对象型 ref：增量的 ref 先归一再级联，children 记录清得掉', async () => {
    // 增量里的 ref 是宿主推来的实例，未必与树里那个是同一个对象（对象型 ref
    // 尤其如此）。不归一的话 `applyDelta` 按 ref 查 `children` 一律查不到 ——
    // 级联清理对对象型 ref 完全失效（children 记录残留）。
    const watchers: ((delta: unknown) => void)[] = [];
    const source = {
      listChildren: async (ref: { path: string }) => {
        if (ref.path === '') return [{ ref: { path: 'a' }, name: 'a', kind: 'dir' as const }];
        if (ref.path === 'a') return [{ ref: { path: 'a/b' }, name: 'b', kind: 'dir' as const }];
        return [];
      },
      reveal: async () => [],
      watch: (_ref: { path: string }, handlers: { onDelta: (delta: unknown) => void }) => {
        watchers.push(handlers.onDelta);
        return () => {};
      },
    };
    const store = createTreeStore(source, {
      roots: [{ ref: { path: '' }, name: '' }],
      idOf: objIdOf,
    });
    await store.init([{ ref: { path: '' }, name: '' }]);
    await store.expand({ path: 'a' });
    await store.expand({ path: 'a/b' });

    // 宿主推来的是**全新的实例**（模拟序列化往返后的 ref）。
    watchers.forEach((onDelta) => onDelta({ type: 'remove', parent: { path: '' }, ref: { path: 'a' } }));

    const view = store.getView();
    const childrenKeys = [...view.snapshot.children.keys()].map(objIdOf);
    expect(childrenKeys).not.toContain('a');
    expect(childrenKeys).not.toContain('a/b');
  });
});

describe('rename 的前缀迁移', () => {
  it('目录改名后，子树 children 键与展开态迁到新前缀', async () => {
    const base = createMemoryDeltaSource({
      tree: {
        'old/sub': { kind: 'dir' },
        'old/sub/x.ts': { kind: 'file' },
      },
    });
    const source = { ...base, renameRef: hostRename };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    await store.expand('old/sub');
    expect(store.getView().snapshot.children.get('old/sub')).toHaveLength(1);
    expect(store.getView().expanded.has('old/sub')).toBe(true);

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    const view = store.getView();
    expect(view.snapshot.children.has('old/sub')).toBe(false);
    expect(view.snapshot.children.has('old/renamed')).toBe(true);
    expect(view.snapshot.children.get('old/renamed')).toHaveLength(1);
    expect(view.expanded.has('old/sub')).toBe(false);
    expect(view.expanded.has('old/renamed')).toBe(true);
  });

  it('改名同时更新名字与身份', async () => {
    const source = {
      ...createMemoryDeltaSource({ tree: { 'old/sub': { kind: 'dir' } } }),
      renameRef: hostRename,
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    // 订阅是按目录建立的：得先展开父目录，增量才送得到。
    await store.expand('old');

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    const view = store.getView();
    // 名字与身份是两件事：名字走 applyDelta（并按新名重排），身份走迁移。
    expect(view.snapshot.children.get('old')?.[0]?.name).toBe('renamed');
    expect(view.snapshot.children.get('old')?.[0]?.ref).toBe('old/renamed');
  });

  it('改名的目录若正被订阅，旧目标退订并按新身份重新订阅', async () => {
    const stopped: string[] = [];
    const subscribed: string[] = [];
    const base = createMemoryDeltaSource({ tree: { 'old/sub': { kind: 'dir' } } });
    const source = {
      ...base,
      renameRef: hostRename,
      // 包一层：既保留 fake 的注册逻辑（增量要送得到），又记录订阅与退订。
      watch: (ref: string, handlers: Parameters<typeof base.watch>[1]) => {
        subscribed.push(ref);
        const realStop = base.watch(ref, handlers);
        return () => {
          stopped.push(ref);
          realStop();
        };
      },
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    await store.expand('old/sub');
    expect(subscribed).toContain('old/sub');

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    // 旧目标必须退订：按路径订阅的后端，旧路径的订阅在改名后已经失效。
    expect(stopped).toContain('old/sub');
    // 新身份必须重新订阅：否则改名后的目录子树收不到增量，树会陈旧。
    expect(subscribed).toContain('old/renamed');
  });

  it('改名的子树里已折叠的目录不被重新订阅', async () => {
    const subscribed: string[] = [];
    const base = createMemoryDeltaSource({ tree: { 'old/sub': { kind: 'dir' }, 'old/sub/deep': { kind: 'dir' } } });
    const source = {
      ...base,
      renameRef: hostRename,
      watch: (ref: string, handlers: Parameters<typeof base.watch>[1]) => {
        subscribed.push(ref);
        return base.watch(ref, handlers);
      },
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    await store.expand('old/sub');
    await store.expand('old/sub/deep');
    store.collapse('old/sub/deep');
    subscribed.length = 0;

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    // 折叠着的目录本来就没订阅，不该因为改名被订上。
    expect(subscribed).not.toContain('old/renamed/deep');
    expect(subscribed).toContain('old/renamed');
  });

  it('选中项在改名的子树里时，选中身份跟着迁移', async () => {
    const source = {
      ...createMemoryDeltaSource({ tree: { 'old/sub': { kind: 'dir' }, 'old/sub/x.ts': { kind: 'file' } } }),
      renameRef: hostRename,
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    await store.expand('old/sub');
    store.select('old/sub/x.ts');

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    expect(store.getView().selected).toBe('old/renamed/x.ts');
  });

  it('宿主没提供 renameRef 时退化为只改名，不迁移前缀', async () => {
    const source = createMemoryDeltaSource({
      tree: {
        'old/sub': { kind: 'dir' },
        'old/sub/x.ts': { kind: 'file' },
      },
    });
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    await store.expand('old/sub');

    source.push({ type: 'rename', parent: 'old', ref: 'old/sub', name: 'renamed', newRef: 'old/renamed' });
    const view = store.getView();
    // 节点名换了，身份与子树键保持原样（宿主没给迁移规则的已知降级）。
    expect(view.snapshot.children.get('old')?.[0]?.name).toBe('renamed');
    expect(view.snapshot.children.has('old/sub')).toBe(true);
    expect(view.expanded.has('old/sub')).toBe(true);
  });

  it('父目录未加载时整条 rename 增量被忽略，不留半迁移状态', async () => {
    const source = {
      ...createMemoryDeltaSource({ tree: { 'old/mid': { kind: 'dir' }, 'old/mid/sub': { kind: 'dir' } } }),
      renameRef: hostRename,
    };
    const store = createTreeStore(source, { roots: [{ ref: 'old', name: '' }] });
    await store.init([{ ref: 'old', name: '' }]);
    // 直接展开孙目录：它的 children 加载了，但父目录 'old/mid' 没加载过。
    await store.expand('old/mid/sub');
    expect(store.getView().snapshot.children.has('old/mid/sub')).toBe(true);

    source.push({ type: 'rename', parent: 'old/mid', ref: 'old/mid/sub', name: 'renamed', newRef: 'old/mid/renamed' });
    const view = store.getView();
    // 名字与身份要么都变、要么都不变：只迁身份不改名会让树里出现
    // 「名字是旧的、身份是新的」的节点。
    expect(view.snapshot.children.has('old/mid/sub')).toBe(true);
    expect(view.snapshot.children.has('old/mid/renamed')).toBe(false);
  });

  it('父目录已加载但列表里没有该节点时，整条 rename 增量被忽略', async () => {
    // 内存数据源的根是 ''：'other' 是根的子节点，'mid' 不是。
    const source = {
      ...createMemoryDeltaSource({ tree: { other: { kind: 'file' } } }),
      renameRef: hostRename,
    };
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    // 父目录（根）加载了，但它的 children 列表里**没有** 'mid'。
    expect(
      store
        .getView()
        .snapshot.children.get('')
        ?.map((n) => n.ref)
    ).toEqual(['other']);
    // 'mid' 自己的 children 之前被加载过。
    await store.expand('mid');
    expect(store.getView().snapshot.children.has('mid')).toBe(true);

    source.push({ type: 'rename', parent: '', ref: 'mid', name: 'renamed', newRef: 'renamed' });
    const view = store.getView();
    // 父目录已加载 ≠ 节点在父的列表里。列表里没有该节点时改名无处可落，
    // 却仍做身份迁移就会留下一条没人引用的孤儿记录。
    expect(view.snapshot.children.has('mid')).toBe(true);
    expect(view.snapshot.children.has('renamed')).toBe(false);
  });
});

describe('rename × 对象型 ref', () => {
  // 桌面的 `ChatFileRef` 就是对象型 `{ pe_id, relative_path }`。增量里的 ref 是
  // 宿主推来的**新实例**，与父节点 children 列表里那个不是同一个对象——包里所有
  // 按 `===` 的匹配都会落空。钉住「名字与身份都改得掉」。
  type ObjRef = { path: string };

  /** 按 id 取某个目录下已加载的 children（children 的键是树里的实例，不能按引用查）。 */
  const kidsOf = (store: ReturnType<typeof createTreeStore<ObjRef>>, path: string) =>
    [...store.getView().snapshot.children.entries()]
      .find(([key]) => key.path === path)?.[1]
      ?.map((n) => ({ name: n.name, refPath: n.ref.path }));

  /**
   * 对象型数据源 + 增量推送。`listChildren` 每次都造**新** ref 实例（同桌面）。
   *
   * `withRename` 决定宿主是否提供 `renameRef`（改名后的身份迁移规则）。不提供时
   * 包退化为「只改名、不迁子树」——那条降级路径在对象型 ref 下同样要生效。
   */
  const objectDeltaSource = (spec: Record<string, { kind: 'dir' | 'file' }>, withRename = false) => {
    const base = createMemorySource({ tree: spec as MemoryTree });
    const watchers = new Set<(delta: FileTreeDelta<ObjRef>) => void>();
    return {
      async listChildren(ref: ObjRef) {
        const nodes = await base.listChildren(ref.path);
        // 每次造新实例：这正是对象型 ref 在真实宿主下的形状（增量推来的 ref
        // 与树里那个不是同一个对象）。
        return nodes.map((node) => Object.assign({}, node, { ref: { path: node.ref } }));
      },
      async reveal() {
        return [];
      },
      watch(_ref: ObjRef, handlers: { onDelta: (delta: FileTreeDelta<ObjRef>) => void }) {
        watchers.add(handlers.onDelta);
        return () => {
          watchers.delete(handlers.onDelta);
        };
      },
      ...(withRename ? { renameRef: objectHostRename } : {}),
      push(delta: FileTreeDelta<ObjRef>) {
        watchers.forEach((w) => w(delta));
      },
    };
  };

  it('对象型 ref：改名同时改显示名与身份（不是只迁身份）', async () => {
    // 内存数据源的根是 ''：根的 children 就是 'old' 这一层。
    const source = objectDeltaSource({ old: { kind: 'dir' }, 'old/sub': { kind: 'dir' } }, true);
    const store = createTreeStore<ObjRef>(source, { roots: [{ ref: { path: '' }, name: '' }], idOf: objIdOf });
    await store.init([{ ref: { path: '' }, name: '' }]);
    // 订阅随「展开」建立（init 不订阅），先展开根才收得到增量。
    await store.expand({ path: '' });
    expect(kidsOf(store, '')?.map((n) => n.name)).toEqual(['old']);

    // 增量推来的是**全新实例**（宿主每次算身份都会新建对象）。
    source.push({
      type: 'rename',
      parent: { path: '' },
      ref: { path: 'old' },
      name: 'renamed',
      newRef: { path: 'renamed' },
    });

    // 显示名必须改掉：只迁身份不改名会留下「ref 是新的、名字还是旧的」的半迁移。
    expect(kidsOf(store, '')).toEqual([{ name: 'renamed', refPath: 'renamed' }]);
  });

  it('对象型 ref：子树身份跟着迁移（展开态不丢）', async () => {
    const source = objectDeltaSource(
      { old: { kind: 'dir' }, 'old/sub': { kind: 'dir' }, 'old/sub/x.ts': { kind: 'file' } },
      true
    );
    const store = createTreeStore<ObjRef>(source, { roots: [{ ref: { path: '' }, name: '' }], idOf: objIdOf });
    await store.init([{ ref: { path: '' }, name: '' }]);
    await store.expand({ path: '' });
    await store.expand({ path: 'old' });
    await store.expand({ path: 'old/sub' });
    expect([...store.getView().expanded].map(objIdOf)).toContain('old/sub');

    // 改的是 'old' 这个名字，它的子树（'old/sub' 及更深）整体迁到新前缀。
    source.push({
      type: 'rename',
      parent: { path: '' },
      ref: { path: 'old' },
      name: 'renamed',
      newRef: { path: 'renamed' },
    });

    const view = store.getView();
    const expandedIds = [...view.expanded].map(objIdOf);
    expect(expandedIds).toContain('renamed/sub');
    expect(expandedIds).not.toContain('old/sub');
    // 子目录的 children 记录也迁到了新键下，且子节点内容还在。
    const childKeys = [...view.snapshot.children.keys()].map(objIdOf);
    expect(childKeys).toContain('renamed/sub');
    expect(childKeys).not.toContain('old/sub');
    expect(kidsOf(store, 'renamed/sub')?.map((n) => n.name)).toEqual(['x.ts']);
  });

  it('对象型 ref：宿主没给 renameRef 时仍改得掉名字', async () => {
    const source = objectDeltaSource({ old: { kind: 'dir' }, 'old/sub': { kind: 'dir' } });
    const store = createTreeStore<ObjRef>(source, { roots: [{ ref: { path: '' }, name: '' }], idOf: objIdOf });
    await store.init([{ ref: { path: '' }, name: '' }]);
    await store.expand({ path: '' });

    source.push({
      type: 'rename',
      parent: { path: '' },
      ref: { path: 'old' },
      name: 'renamed',
      newRef: { path: 'renamed' },
    });

    // 降级路径（只改名、不迁子树）在对象型 ref 下同样要改得掉名字。
    expect(kidsOf(store, '')?.map((n) => n.name)).toEqual(['renamed']);
  });

  it('对象型 ref：列表里没有该节点时整条增量仍被忽略', async () => {
    // 根的 children 只有 'other'；'mid' 不是根的直接子节点（它的 children 可以被
    // 单独加载，但不在根的列表里）—— 改名无处可落。
    const source = objectDeltaSource({ other: { kind: 'file' }, 'deep/mid/x.ts': { kind: 'file' } }, true);
    const store = createTreeStore<ObjRef>(source, { roots: [{ ref: { path: '' }, name: '' }], idOf: objIdOf });
    await store.init([{ ref: { path: '' }, name: '' }]);
    expect(
      kidsOf(store, '')
        ?.map((n) => n.name)
        .toSorted()
    ).toEqual(['deep', 'other']);
    // 'deep/mid' 不在根的列表里，但它自己的 children 被加载过。
    await store.expand({ path: 'deep/mid' });
    expect([...store.getView().snapshot.children.keys()].map(objIdOf)).toContain('deep/mid');

    source.push({
      type: 'rename',
      parent: { path: '' },
      ref: { path: 'deep/mid' },
      name: 'renamed',
      newRef: { path: 'deep/renamed' },
    });

    const childKeys = [...store.getView().snapshot.children.keys()].map(objIdOf);
    expect(childKeys).toContain('deep/mid');
    expect(childKeys).not.toContain('deep/renamed');
  });

  it('对象型 ref：宿主没传 idOf 时按引用比，不会把整棵树认成同一个节点', async () => {
    // `idOf` 缺省是 `String()`，对对象型 ref 恒为 '[object Object]'。若实现先
    // canonical 再按 id 比，整棵树的节点会坍缩成同一个——这条钉住「没 idOf 也不误伤」。
    const source = objectDeltaSource({ a: { kind: 'dir' }, b: { kind: 'dir' } }, true);
    const store = createTreeStore<ObjRef>(source, { roots: [{ ref: { path: '' }, name: '' }] });
    await store.init([{ ref: { path: '' }, name: '' }]);
    expect(kidsOf(store, '')?.map((n) => n.name)).toEqual(['a', 'b']);

    source.push({
      type: 'rename',
      parent: { path: '' },
      ref: { path: 'a' },
      name: 'renamed',
      newRef: { path: 'renamed' },
    });

    // 增量里的 ref 是全新实例，与列表里的不是同一个对象 → 按引用比找不到，
    // 整条增量被忽略。b 的名字绝不能被顺带改掉。
    expect(kidsOf(store, '')?.map((n) => n.name)).toEqual(['a', 'b']);
  });
});

describe('reload', () => {
  it('重新拉取目录内容并整体替换旧的 children', async () => {
    const listChildren = vi.fn(async (ref: string) => {
      if (ref === 'd') return [{ ref: 'd/x.ts', name: 'x.ts', kind: 'file' as const }];
      return [];
    });
    const source = { listChildren, reveal: async () => [] };
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }] });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('d');
    expect(
      store
        .getView()
        .snapshot.children.get('d')
        ?.map((n) => n.name)
    ).toEqual(['x.ts']);
    // 第二次返回不同的内容
    listChildren.mockResolvedValue([{ ref: 'd/y.ts', name: 'y.ts', kind: 'file' as const }]);
    await store.reload('d');
    expect(
      store
        .getView()
        .snapshot.children.get('d')
        ?.map((n) => n.name)
    ).toEqual(['y.ts']);
  });

  it('reload 不改变展开态、不重复订阅', async () => {
    const stop = vi.fn();
    const watch = vi.fn(() => stop);
    const source = { listChildren: async () => [], reveal: async () => [], watch };
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }] });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('d');
    const subscribesBefore = watch.mock.calls.length;
    await store.reload('d');
    expect(watch.mock.calls.length).toBe(subscribesBefore); // 不重复订阅
    expect([...store.getView().expanded]).toContain('d'); // 展开态不变
  });

  it('reload 失败时把该目录标成错误，其余树照常', async () => {
    // 重连后重拉失败是真实场景：目录标成错误占位（与 expand 失败一致），
    // 而不是静默保留旧内容假装成功。
    const listChildren = vi.fn(async (ref: string) => {
      if (ref === 'd') return [{ ref: 'd/x.ts', name: 'x.ts', kind: 'file' as const }];
      return [];
    });
    const source = { listChildren, reveal: async () => [] };
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }] });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('d');
    expect(store.getView().snapshot.errors.has('d')).toBe(false);

    listChildren.mockRejectedValue(new Error('EACCES'));
    await store.reload('d');
    expect(store.getView().snapshot.errors.get('d')).toContain('EACCES');
  });
});

describe('根节点元数据', () => {
  it('roots 的 name 与 meta 传进树节点', async () => {
    const source = createMemorySource({ tree: { 'a.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '项目', meta: { removable: true } }] });
    await store.init([{ ref: '', name: '项目', meta: { removable: true } }]);
    const root = store.getView().snapshot.roots[0];
    expect(root.name).toBe('项目');
    expect(root.meta?.removable).toBe(true);
  });
});

describe('状态持久化', () => {
  it('stateAdapter 能把展开态存下来并在下次 init 时恢复', async () => {
    const saved: { expanded: string[] } = { expanded: [] };
    const adapter = {
      load: () => saved,
      save: (state: { expanded: string[] }) => {
        saved.expanded = state.expanded as string[];
      },
    };
    const source = createMemorySource({ tree: { 'a/b.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('a');
    expect(saved.expanded).toContain('a');
  });

  it('存的是最新的展开态：连续展开两个目录后保存的是两个都在', async () => {
    const saves: { expanded: string[] }[] = [];
    const adapter = {
      load: () => null,
      save: (state: { expanded: string[] }) => {
        saves.push({ expanded: [...state.expanded] });
      },
    };
    const source = createMemorySource({ tree: { a: { kind: 'dir' }, b: { kind: 'dir' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('a');
    await store.expand('b');
    // 最后一次保存必须包含两个目录——存旧值（只有 a）说明写的是 setView 之前的快照
    expect(saves.at(-1)?.expanded).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('折叠后保存的是折叠之后的展开态', async () => {
    const saves: { expanded: string[] }[] = [];
    const adapter = {
      load: () => null,
      save: (state: { expanded: string[] }) => {
        saves.push({ expanded: [...state.expanded] });
      },
    };
    const source = createMemorySource({ tree: { a: { kind: 'dir' }, b: { kind: 'dir' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('a');
    await store.expand('b');
    store.collapse('a');
    expect(saves.at(-1)?.expanded).toEqual(['b']);
  });

  it('选中态也会被保存', async () => {
    const saves: { selected: string | null }[] = [];
    const adapter = {
      load: () => null,
      save: (state: { selected: string | null }) => {
        saves.push({ selected: state.selected });
      },
    };
    const source = createMemorySource({ tree: { 'a.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    store.select('a.ts');
    expect(saves.at(-1)?.selected).toBe('a.ts');
  });

  it('init 时从 stateAdapter 恢复展开态与选中态', async () => {
    const adapter = {
      load: () => ({ expanded: ['a'], selected: 'a/b.ts' }),
      save: () => {},
    };
    const source = createMemorySource({ tree: { 'a/b.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    const view = store.getView();
    expect(view.expanded.has('a')).toBe(true);
    expect(view.selected).toBe('a/b.ts');
  });

  it('恢复出来的展开目录会把子节点取回来（否则它在树上是个空目录）', async () => {
    const adapter = {
      load: () => ({ expanded: ['a'] }),
      save: () => {},
    };
    const source = createMemorySource({ tree: { 'a/b.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    expect(store.getView().snapshot.children.get('a')).toHaveLength(1);
  });

  it('宿主没给 stateAdapter 时不报错，展开态只是留在内存里', async () => {
    const source = createMemorySource({ tree: { a: { kind: 'dir' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }] });
    await store.init([{ ref: '', name: '' }]);
    await store.expand('a');
    expect(store.getView().expanded.has('a')).toBe(true);
  });

  it('同一个 store 第二次 init 时不再读磁盘（活着的状态压过旧快照）', async () => {
    // store 活过组件时（宿主注入外部 store），组件 remount 会再 init 一次。
    // 那时若又按磁盘上的旧状态重置，用户当前展开的目录会被旧快照盖掉——
    // 「切会话不闪」就白做了。
    let loadCount = 0;
    const adapter = {
      load: () => {
        loadCount += 1;
        return { expanded: ['stale'], selected: null };
      },
      save: () => {},
    };
    const source = createMemorySource({ tree: { a: { kind: 'dir' }, 'stale/keep.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    expect(loadCount).toBe(1);
    expect(store.getView().expanded.has('stale')).toBe(true);

    // 用户当前展开的是 a（磁盘上记的还是 stale）。
    await store.expand('a');
    expect(store.getView().expanded.has('a')).toBe(true);
    await store.init([{ ref: '', name: '' }]);

    // 第二次 init 没有再读磁盘，用户的 a 也没被磁盘上的 stale 冲掉。
    expect(loadCount).toBe(1);
    expect(store.getView().expanded.has('a')).toBe(true);
  });

  it('折叠父目录后恢复：子目录的孤儿展开态不会被展开（否则订阅泄漏）', async () => {
    // `collapse` 只删父不删子（既有语义，与 README 声明的与桌面差异一致），
    // 所以磁盘上可能留下「父不在、子在」的记录。恢复时若照单全收，包会去
    // 展开一个**父目录收起**的目录：用户在树上看不见它，后端却在为它持续
    // 推送增量 —— 静默的订阅泄漏。
    const saved: { expanded: string[] } = { expanded: [] };
    const adapter = {
      load: () => (saved.expanded.length > 0 ? { expanded: saved.expanded } : null),
      save: (state: { expanded: string[] }) => {
        saved.expanded = state.expanded;
      },
    };
    const source = createMemorySource({
      tree: { a: { kind: 'dir' }, 'a/b': { kind: 'dir' }, 'a/b/c.ts': { kind: 'file' } },
    });
    const watch = vi.fn<(ref: string) => () => void>(() => () => {});
    const withWatch = { ...source, watch };

    const first = createTreeStore(withWatch, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await first.init([{ ref: '', name: '' }]);
    await first.expand('a');
    await first.expand('a/b');
    first.collapse('a');

    // 换一个 store（模拟重开会话），从同一份记录恢复。
    watch.mockClear();
    const second = createTreeStore(withWatch, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await second.init([{ ref: '', name: '' }]);

    const view = second.getView();
    expect(view.expanded.has('a')).toBe(false);
    // 父收起的子目录不得被恢复：恢复它 = 订阅一个用户看不见的目录。
    expect(view.expanded.has('a/b')).toBe(false);
    expect(watch.mock.calls.map((c) => c[0])).not.toContain('a/b');
  });

  it('孤儿过滤不误伤正常记录：父在记录里的子目录照常恢复', async () => {
    // 过滤器的判据是「父在不在记录里」。这条钉住它**不会**把正常的层级
    // （a 与 a/b 都在记录里）滤成只剩叶子——滤多了比滤少了更糟。
    const adapter = {
      load: () => ({ expanded: ['a', 'a/b'] }),
      save: () => {},
    };
    const source = createMemorySource({
      tree: { a: { kind: 'dir' }, 'a/b': { kind: 'dir' }, 'a/b/c.ts': { kind: 'file' } },
    });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
    await store.init([{ ref: '', name: '' }]);
    const view = store.getView();
    expect([...view.expanded].toSorted()).toEqual(['a', 'a/b']);
    // 根（顶层 ref）与对象型 ref 也一律保留——见 ports 的「对象型 ref 原样保留」。
  });

  it('恢复时订阅与加载是交错的（订 a → 加载 a → 订 a/b），不是先订满再加载', async () => {
    // 恢复展开态时逐个 expand（串行），不是 Promise.all。差别在**订阅与加载
    // 的交错**：串行是「订 a → 加载 a → 订 a/b → 加载 a/b」，并行会把所有
    // 订阅一次性打完（watch:a, watch:a/b）再去加载。
    //
    // 为什么在意：串行的顺序与用户手动逐个点开目录时完全一致；并行则让子目录
    // 抢在父目录的加载完成之前就被订阅。
    const order: string[] = [];
    const source = {
      listChildren: async (ref: string) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (ref === '') return [{ ref: 'a', name: 'a', kind: 'dir' as const }];
        if (ref === 'a') return [{ ref: 'a/b', name: 'b', kind: 'dir' as const }];
        return [{ ref: 'leaf.ts', name: 'leaf.ts', kind: 'file' as const }];
      },
      reveal: async () => [],
      watch: (ref: string) => {
        order.push(`watch:${ref}`);
        return () => {};
      },
    };
    // listChildren 也要记：只看订阅顺序看不出「加载有没有插在中间」。
    const tracedSource = {
      ...source,
      listChildren: async (ref: string) => {
        const nodes = await source.listChildren(ref);
        order.push(`list:${ref}`);
        return nodes;
      },
    };
    const store = createTreeStore(tracedSource, {
      roots: [{ ref: '', name: '' }],
      stateAdapter: { load: () => ({ expanded: ['a', 'a/b'] }), save: () => {} },
    });
    await store.init([{ ref: '', name: '' }]);

    const watchA = order.indexOf('watch:a');
    const listA = order.indexOf('list:a');
    const watchAB = order.indexOf('watch:a/b');
    expect(watchA).toBeGreaterThanOrEqual(0);
    // 父的订阅与加载都发生在子的订阅之前（串行）。并行时 watchAB 会紧跟
    // watchA，中间没有 list:a。
    expect(listA).toBeGreaterThan(watchA);
    expect(listA).toBeLessThan(watchAB);
  });

  it('宿主的持久化通道抛错时不影响树的可用性', async () => {
    const adapter = {
      load: () => {
        throw new Error('localStorage 坏了');
      },
      save: () => {
        throw new Error('配额满了');
      },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const source = createMemorySource({ tree: { a: { kind: 'dir' } } });
      const store = createTreeStore(source, { roots: [{ ref: '', name: '' }], stateAdapter: adapter });
      await store.init([{ ref: '', name: '' }]);
      await store.expand('a');
      expect(store.getView().expanded.has('a')).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('对象型 ref × 持久化', () => {
  // 这一组钉住审查里那条 Critical：对象型 ref 的宿主把展开态 JSON 序列化持久化
  // 后，`load` 返回的是**反序列化的新实例**——它和树上那个节点不是同一个对象。
  // 包内的簿记（expanded / watched 的键、children 的键、`===` 比较）全部按
  // **引用同一性**工作，不归一的话三件事同时坏掉，而且完全静默。
  //
  // `createObjectRefSource` 每次 listChildren 都造新对象——正是照 README 抄的
  // 宿主 + stateAdapter 会踩的形状。
  it('恢复后目录能正常展开：子节点出现（不是「展开着却空着」）', async () => {
    // 磁盘上记的是展开过的 'a' 与 'a/b'（对象 ref，序列化成 { path: 'a' }）。
    const { adapter } = jsonAdapter({
      expanded: [{ path: 'a' }, { path: 'a/b' }],
      selected: null,
    });
    const source = createObjectRefSource({ tree: objectTree });
    const store = createTreeStore(source, {
      roots: [{ ref: { path: '' }, name: '' }],
      stateAdapter: adapter,
      idOf: objIdOf,
    });
    await store.init([{ ref: { path: '' }, name: '' }]);

    const view = store.getView();
    // 展开态恢复出来了（按 id 判，不按实例）。
    expect([...view.expanded].map(objIdOf).toSorted()).toEqual(['a', 'a/b']);
    // 关键断言：恢复出来的目录**真的取回了子节点**。没有 intern 归一时，
    // withChildren 落在反序列化键下、treeData 拿树上节点的实例去 get → 取不到，
    // 树上就是一个「展开着却空着」的目录。
    const childrenOfPath = (path: string) =>
      [...view.snapshot.children.entries()].find(([key]) => objIdOf(key) === path)?.[1];
    expect(childrenOfPath('a')?.map((n) => n.name)).toEqual(['b']);
    expect(childrenOfPath('a/b')?.map((n) => n.name)).toEqual(['c.ts']);
  });

  it('恢复后的目录能折叠：展开记录消失、订阅退掉', async () => {
    const { adapter } = jsonAdapter({
      expanded: [{ path: 'a' }],
      selected: null,
    });
    const source = createObjectRefSource({ tree: objectTree });
    const { wrapped, subscribed, stopped } = tracedWatch(source);
    const store = createTreeStore(wrapped, {
      roots: [{ ref: { path: '' }, name: '' }],
      stateAdapter: adapter,
      idOf: objIdOf,
    });
    await store.init([{ ref: { path: '' }, name: '' }]);
    expect(subscribed.map((r) => r.path)).toContain('a');

    // 用**磁盘上那种反序列化实例**（宿主视角里它和树上那个一模一样）折叠。
    // 没有归一时 expanded.delete / unsubscribe 都打不中它 → 永远收不起来 + 订阅泄漏。
    store.collapse({ path: 'a' });

    const view = store.getView();
    expect([...view.expanded].map(objIdOf)).not.toContain('a');
    expect(stopped).toContain('a');
  });

  it('恢复后的目录收得到增量：watch 建立在规范实例上', async () => {
    // 恢复路径展开 a 时建立的订阅必须指向**树里那个规范实例**——否则增量
    // 按引用对不上，包收不到（或收到的是错目标的）。
    const { adapter } = jsonAdapter({
      expanded: [{ path: 'a' }],
      selected: null,
    });
    const source = createObjectRefSource({ tree: objectTree });
    const { wrapped, subscribed } = tracedWatch(source);
    const store = createTreeStore(wrapped, {
      roots: [{ ref: { path: '' }, name: '' }],
      stateAdapter: adapter,
      idOf: objIdOf,
    });
    await store.init([{ ref: { path: '' }, name: '' }]);

    // 'a' 只被订了一次。
    const watchA = subscribed.filter((r) => r.path === 'a');
    expect(watchA).toHaveLength(1);
    // 订阅建立在规范实例上：树上 'a' 那个节点的 ref 与 watch 收到的是**同一个对象**。
    const treeA = [...store.getView().snapshot.children.entries()]
      .find(([key]) => objIdOf(key) === '')?.[1]
      ?.find((n) => n.name === 'a')?.ref;
    expect(treeA).toBe(watchA[0]);
  });

  it('持久化往返不破坏对象型 ref 的树（端到端：save → load → 恢复可用）', async () => {
    const { adapter, read } = jsonAdapter();
    const source = createObjectRefSource({ tree: objectTree });
    const first = createTreeStore(source, {
      roots: [{ ref: { path: '' }, name: '' }],
      stateAdapter: adapter,
      idOf: objIdOf,
    });
    await first.init([{ ref: { path: '' }, name: '' }]);
    await first.expand({ path: 'a' });
    // 存下来的记录是序列化过的对象数组。
    expect(read()).toMatchObject({ expanded: [{ path: 'a' }] });

    // 第二个 store（模拟重开会话）从同一份记录恢复。
    const second = createTreeStore(source, {
      roots: [{ ref: { path: '' }, name: '' }],
      stateAdapter: adapter,
      idOf: objIdOf,
    });
    await second.init([{ ref: { path: '' }, name: '' }]);

    const view = second.getView();
    expect([...view.expanded].map(objIdOf)).toContain('a');
    // a 的子节点取回来了（不是空目录）。
    const aEntry = [...view.snapshot.children.entries()].find(([key]) => objIdOf(key) === 'a');
    expect(aEntry?.[1]?.map((n) => n.name)).toEqual(['b']);
  });
});

describe('syncRoots', () => {
  it('更新根的 name 与 meta，不动 children 与展开态', async () => {
    const source = createMemorySource({ tree: { 'a.ts': { kind: 'file' } } });
    const store = createTreeStore(source, { roots: [{ ref: '', name: '旧名' }] });
    await store.init([{ ref: '', name: '旧名' }]);
    await store.expand('');
    store.syncRoots([{ ref: '', name: '新名', meta: { unavailable: true } }]);
    const view = store.getView();
    expect(view.snapshot.roots[0].name).toBe('新名');
    expect(view.snapshot.roots[0].meta?.unavailable).toBe(true);
    expect(view.snapshot.children.get('')?.length).toBe(1); // children 没丢
    expect([...view.expanded]).toContain(''); // 展开态没丢
  });

  it('根集变化时替换根列表', async () => {
    const source = createMemorySource({ tree: {} });
    const store = createTreeStore(source, { roots: [{ ref: '', name: 'A' }] });
    await store.init([{ ref: '', name: 'A' }]);
    store.syncRoots([
      { ref: '', name: 'A' },
      { ref: 'x', name: 'B' },
    ]);
    expect(store.getView().snapshot.roots.map((r) => r.name)).toEqual(['A', 'B']);
  });
});
