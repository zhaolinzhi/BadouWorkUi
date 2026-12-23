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
