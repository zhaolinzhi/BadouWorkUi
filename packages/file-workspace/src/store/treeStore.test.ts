import { describe, expect, it, vi } from 'vitest';
import { createMemoryDeltaSource, createMemorySource } from '../testing/createMemorySource';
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

  it('已加载过的目录不重复请求', async () => {
    const source = createMemorySource({ tree });
    const spy = vi.spyOn(source, 'listChildren');
    const store = createTreeStore(source, ROOT_OPTIONS);
    await store.init(ROOTS);
    const before = spy.mock.calls.length;
    await store.expand('');
    expect(spy.mock.calls.length).toBe(before);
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
