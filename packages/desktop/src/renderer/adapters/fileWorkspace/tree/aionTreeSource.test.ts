/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `aionTreeSource` 的测试。
 *
 * 传输端口是**假的**（订阅请求记下来、快照由测试自己给）—— 这一层要测的是
 * 「包的一次性接口 ↔ 桌面的批量订阅」之间的接线，不是 WS 本身。订阅聚合器
 * 用**真的**（`subscriptionRegistry`）：祖先可见性与「watch 先于 listChildren」
 * 的协作正是跨这两个模块的，mock 掉它就测不到了。
 */

import { describe, expect, it, vi } from 'vitest';

import type { SubscribeResult, SubscriptionPort } from '../transport/subscriptionRegistry';
import { createSubscriptionRegistry } from '../transport/subscriptionRegistry';

// 搜索源会去建真的 WS 连接（`initExplorerRuntime`）—— 本文件只测「search 是否
// 被委托过去」，不跑真的搜索流（那由 searchSource.test.ts 覆盖）。
vi.mock('../searchSource', () => ({
  createAionSearchSource: vi.fn(() => ({ search: vi.fn(async () => []), cancel: vi.fn() })),
}));

import type { FileSearchHit, FileTreeSource } from '@badouwork/file-workspace';

import type { Change, DirRef, Entry } from '../../../pages/conversation/explorer/explorerModel';
import { createAionTreeSource } from './aionTreeSource';
import { createAionSearchSource } from '../searchSource';

/** 把这一 tick 的微任务（含订阅响应与它的 `.then`）跑干净。 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** NUL 分隔符 —— 桌面身份的分隔约定（写死在测试里，防止实现悄悄换掉）。 */
const SEP = '\0';

const key = (peId: string, rel: string): string => `${peId}${SEP}${rel}`;

const dir = (name: string): Entry => ({ name, kind: 'dir' });
const file = (name: string): Entry => ({ name, kind: 'file' });

type Harness = {
  port: SubscriptionPort;
  subscribe: ReturnType<typeof vi.fn>;
  unsubscribe: ReturnType<typeof vi.fn>;
  /** 改 `fs/subscribe` 返回的清单（按目录的相对路径给）。 */
  respondWith: (entriesByRel: Record<string, Entry[]>) => void;
};

/** 假的传输端口：`fs/subscribe` 按目录的相对路径给出清单，缺省给一个 `child`。 */
const makeHarness = (initial: Record<string, Entry[]> = {}): Harness => {
  const tables: Record<string, Entry[]> = { ...initial };
  const subscribe = vi.fn(
    async (refs: DirRef[]): Promise<SubscribeResult> => ({
      snapshots: refs.map((r) => ({ target: r, entries: tables[r.relative_path] ?? [dir('child')] })),
    })
  );
  const unsubscribe = vi.fn();
  const port: SubscriptionPort = { subscribe, unsubscribe };
  return {
    port,
    subscribe,
    unsubscribe,
    respondWith: (next: Record<string, Entry[]>) => Object.assign(tables, next),
  };
};

const relsOf = (calls: ReturnType<typeof vi.fn>, index: number): string[] =>
  (calls.mock.calls[index][0] as DirRef[]).map((r) => r.relative_path);

const relsOfLatest = (calls: ReturnType<typeof vi.fn>): string[] => relsOf(calls, calls.mock.calls.length - 1);

/** 包的一次性搜索命中，用来断言「search 被委托给了搜索源」。 */
const HIT: FileSearchHit<string>[] = [{ ref: key('peA', 'a/x.ts'), name: 'x.ts' }];

describe('aionTreeSource — listChildren', () => {
  it('watch 已经拿到的目录直接返回快照，不再发第二次订阅请求', async () => {
    const h = makeHarness();
    h.respondWith({ '': [dir('a')] });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    // 包的时序：展开一个目录时**先 watch、后 listChildren**（`treeStore.ts:547`）。
    const stop = source.watch(key('peA', ''), { onDelta: () => {} });
    // registry 的 reconcile 在微任务里，订阅响应回来后快照才落到缓存。
    await flush();

    const children = await source.listChildren(key('peA', ''));

    expect(children).toEqual([{ ref: key('peA', 'a'), name: 'a', kind: 'dir', childrenLoaded: false }]);
    // 关键：一次展开只有一次往返。
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    stop();
  });

  it('registry 里没有该目录的快照时自己发一次单目录订阅', async () => {
    const h = makeHarness({ 'a/b': [file('x.ts')] });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    const children = await source.listChildren(key('peA', 'a/b'));

    // 祖先没订过 → 它不在 want 里 → 走「绕开 want 直接问一次」那条路。
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    expect(relsOf(h.subscribe, 0)).toEqual(['a/b']);
    expect(children).toEqual([{ ref: key('peA', 'a/b/x.ts'), name: 'x.ts', kind: 'file', childrenLoaded: true }]);
  });

  it('目录已在 want 里（watch 刚订上）→ 等这次订阅的响应，不额外发请求', async () => {
    const h = makeHarness({ 'a/b': [file('x.ts')] });
    const registry = createSubscriptionRegistry(h.port);
    const source = createAionTreeSource({ registry });

    // 祖先链订齐 → a/b 进 want，但请求还在微任务里、响应还没回来。
    const stopRoot = registry.watch(key('peA', ''), {});
    const stopA = registry.watch(key('peA', 'a'), {});
    const stopB = source.watch(key('peA', 'a/b'), { onDelta: () => {} });

    // 不等 flush 就取：此刻缓存里还没有，靠 `settle` 等这次订阅的响应落定。
    const children = await source.listChildren(key('peA', 'a/b'));

    // 没有为它单独再发一次请求 —— 等的是 watch 那一次的响应。
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    expect(children).toEqual([{ ref: key('peA', 'a/b/x.ts'), name: 'x.ts', kind: 'file', childrenLoaded: true }]);
    stopB();
    stopA();
    stopRoot();
  });

  it('祖先被折叠的目录（不在 want 里）用 fetchListing 取一次，且不留订阅残留', async () => {
    const h = makeHarness({ 'a/b': [file('x.ts')] });
    const registry = createSubscriptionRegistry(h.port);
    const source = createAionTreeSource({ registry });

    // 只订根、不订 a → a/b 不在 want 里。
    const stopRoot = source.watch(key('peA', ''), { onDelta: () => {} });
    await flush();
    expect(registry.isWanted(key('peA', 'a/b'))).toBe(false);

    const callsBefore = h.subscribe.mock.calls.length;
    const children = await source.listChildren(key('peA', 'a/b'));

    // 绕开 want 直接问了一次，但没有把它挂进订阅集合。
    expect(h.subscribe.mock.calls.length).toBe(callsBefore + 1);
    expect(relsOfLatest(h.subscribe)).toEqual(['a/b']);
    expect(registry.getSubscribedForTest()).toEqual([key('peA', '')]);
    // 也不进快照缓存：它不属于任何订阅。
    expect(registry.getSnapshot(key('peA', 'a/b'))).toBeUndefined();
    expect(children).toEqual([{ ref: key('peA', 'a/b/x.ts'), name: 'x.ts', kind: 'file', childrenLoaded: true }]);
    stopRoot();
  });

  it('订阅失败时按空目录渲染，不抛错（抛错会让包把健康的树染成错误占位）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const subscribe = vi.fn(async (): Promise<SubscribeResult> => {
      throw new Error('socket down');
    });
    const registry = createSubscriptionRegistry({ subscribe, unsubscribe: vi.fn() });
    const source = createAionTreeSource({ registry });

    await expect(source.listChildren(key('peA', 'a/b'))).resolves.toEqual([]);
    warn.mockRestore();
  });

  it('unavailable 的根直接返回空数组，且不发请求（否则置灰与 statusIcon 被错误占位顶掉）', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({
      registry: createSubscriptionRegistry(h.port),
      roots: [{ pe_id: 'peA', unavailable: true }],
    });

    await expect(source.listChildren(key('peA', ''))).resolves.toEqual([]);
    expect(h.subscribe).not.toHaveBeenCalled();
  });

  it('roots 里的根即使不可用，也不受「祖先未声明」影响（根的祖先链只有它自己）', async () => {
    const h = makeHarness();
    h.respondWith({ '': [dir('src')] });
    const source = createAionTreeSource({
      registry: createSubscriptionRegistry(h.port),
      roots: [{ pe_id: 'peA' }, { pe_id: 'peB', runtimeStatus: 'missing', unavailable: true }],
    });

    // 可用 → 正常取；不可用 → 空数组且不发请求。
    await expect(source.listChildren(key('peA', ''))).resolves.toHaveLength(1);
    await expect(source.listChildren(key('peB', ''))).resolves.toEqual([]);
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    expect(relsOf(h.subscribe, 0)).toEqual(['']);
  });

  it('桌面的增量更新快照缓存：delta 之后 listChildren 拿到的是含增量的最新清单', async () => {
    const h = makeHarness({ '': [dir('a')] });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    const stop = source.watch(key('peA', ''), { onDelta: () => {} });
    await flush();

    source.applyNotification('fs/delta', {
      target: { pe_id: 'peA', relative_path: '' },
      changes: [{ op: 'added', name: 'b', kind: 'dir' }],
    });

    // 宿主在 reveal / 重新展开时会再调 listChildren —— 不能返回订阅那一刻的旧清单。
    const children = await source.listChildren(key('peA', ''));
    expect(children.map((c) => c.name)).toEqual(['a', 'b']);
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    stop();
  });

  it('runtimeStatus 不是 available 的根（没显式给 unavailable）也按不可达处理：返回 [] 不发请求', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({
      registry: createSubscriptionRegistry(h.port),
      roots: [{ pe_id: 'peA', runtimeStatus: 'missing' }],
    });

    await expect(source.listChildren(key('peA', ''))).resolves.toEqual([]);
    expect(h.subscribe).not.toHaveBeenCalled();
  });

  it('setRoots 更新状态后按新集合判定可达', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({
      registry: createSubscriptionRegistry(h.port),
      roots: [{ pe_id: 'peA', runtimeStatus: 'available' }],
    });

    await expect(source.listChildren(key('peA', ''))).resolves.toHaveLength(1);
    source.setRoots([{ pe_id: 'peA', runtimeStatus: 'missing' }]);
    await expect(source.listChildren(key('peA', ''))).resolves.toEqual([]);
  });

  it('桌面条目投影成包节点：symlink 归入 file、excluded 透传、目录未取回标 childrenLoaded: false', async () => {
    const h = makeHarness();
    h.respondWith({
      '': [
        { name: 'a', kind: 'dir' },
        { name: 'link', kind: 'symlink' },
        { name: 'ig', kind: 'file', excluded: true },
      ],
    });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    const children = await source.listChildren(key('peA', ''));

    expect(children).toEqual([
      { ref: key('peA', 'a'), name: 'a', kind: 'dir', childrenLoaded: false },
      { ref: key('peA', 'link'), name: 'link', kind: 'file', childrenLoaded: true },
      { ref: key('peA', 'ig'), name: 'ig', kind: 'file', childrenLoaded: true, excluded: true },
    ]);
  });
});

describe('aionTreeSource — watch', () => {
  it('返回解订函数；解订后不再收推送', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });
    const onDelta = vi.fn();

    const stop = source.watch(key('peA', ''), { onDelta });
    await flush();
    source.notifyReconnect(); // 清掉「已声明」集合，免得下面的断言混进重连语义
    await flush();

    source.applyNotification('fs/delta', {
      target: { pe_id: 'peA', relative_path: '' },
      changes: [{ op: 'added', name: 'x.ts', kind: 'file' }],
    });
    expect(onDelta).toHaveBeenCalledTimes(1);

    stop();
    source.applyNotification('fs/delta', {
      target: { pe_id: 'peA', relative_path: '' },
      changes: [{ op: 'added', name: 'y.ts', kind: 'file' }],
    });
    expect(onDelta).toHaveBeenCalledTimes(1);
  });

  it('桌面的增量被翻成包的事件形状（registry → translateDelta → onDelta）', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });
    const onDelta = vi.fn();
    // 祖先先订上 —— a 要可见（在 want 里）才收得到推送。
    const stopRoot = source.watch(key('peA', ''), { onDelta: () => {} });
    const stopA = source.watch(key('peA', 'a'), { onDelta });
    await flush();

    source.applyNotification('fs/delta', {
      target: { pe_id: 'peA', relative_path: 'a' },
      changes: [
        { op: 'added', name: 'new.ts', kind: 'file' },
        { op: 'removed', name: 'gone.ts' },
        { op: 'renamed', from: 'old.ts', to: 'fresh.ts' },
        { op: 'modified', name: 'edited.ts' },
      ],
    });

    const parent = key('peA', 'a');
    expect(onDelta.mock.calls.map((call) => (call[0] as { type: string }).type)).toEqual([
      'add',
      'remove',
      'rename',
      'modified',
    ]);
    expect(onDelta).toHaveBeenCalledWith({
      type: 'add',
      parent,
      node: { ref: key('peA', 'a/new.ts'), name: 'new.ts', kind: 'file', childrenLoaded: true },
    });
    expect(onDelta).toHaveBeenCalledWith({ type: 'remove', parent, ref: key('peA', 'a/gone.ts') });
    expect(onDelta).toHaveBeenCalledWith({
      type: 'rename',
      parent,
      ref: key('peA', 'a/old.ts'),
      name: 'fresh.ts',
      newRef: key('peA', 'a/fresh.ts'),
    });
    stopA();
    stopRoot();
  });

  it('折叠父目录后，子目录的订阅被退掉（registry 的 want 语义经由 source.watch 生效）', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    const stopRoot = source.watch(key('peA', ''), { onDelta: () => {} });
    const stopA = source.watch(key('peA', 'a'), { onDelta: () => {} });
    // a/b 自己的订阅还在（包的 collapse 只退订被折叠的那一个）。
    source.watch(key('peA', 'a/b'), { onDelta: () => {} });
    await flush();
    expect(relsOfLatest(h.subscribe).toSorted()).toEqual(['', 'a', 'a/b']);

    // 折叠 a：a 与 a/b 一起退（后者的退订是这一层要补的语义）。
    stopA();
    await flush();

    expect(h.unsubscribe).toHaveBeenCalledTimes(1);
    expect(relsOfLatest(h.unsubscribe).toSorted()).toEqual(['a', 'a/b']);

    stopRoot();
  });

  it('连接状态变化转发给包的 watch 回调（onStatus）', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });
    const onStatus = vi.fn();

    const stop = source.watch(key('peA', ''), { onDelta: () => {}, onStatus });
    await flush();

    source.notifyConnectionStatus('disconnected');
    expect(onStatus).toHaveBeenCalledWith('disconnected');
    source.notifyConnectionStatus('connected');
    expect(onStatus).toHaveBeenLastCalledWith('connected');
    stop();
  });

  it('fs/snapshot 通知：回调宿主 onSnapshot（供其调 store.reload），缓存已更新', async () => {
    const h = makeHarness({ '': [dir('a')] });
    const onSnapshot = vi.fn();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port), onSnapshot });

    const stop = source.watch(key('peA', ''), { onDelta: () => {} });
    await flush();

    source.applyNotification('fs/snapshot', {
      target: { pe_id: 'peA', relative_path: '' },
      entries: [file('fresh.ts')],
    });

    expect(onSnapshot).toHaveBeenCalledWith(key('peA', ''));
    // 宿主 reload 走 listChildren → 快路径直接拿到重扫后的清单，不再发请求。
    const children = await source.listChildren(key('peA', ''));
    expect(children.map((c) => c.name)).toEqual(['fresh.ts']);
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    stop();
  });

  it('折叠后再展开：等待新订阅的响应，不命中折叠前的旧快照', async () => {
    const h = makeHarness();
    let round = 0;
    h.subscribe.mockImplementation(async (refs: DirRef[]): Promise<SubscribeResult> => {
      round += 1;
      const entries = round === 1 ? [dir('old')] : [dir('new')];
      return { snapshots: refs.map((target) => ({ target, entries })) };
    });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });

    const stop1 = source.watch(key('peA', ''), { onDelta: () => {} });
    await flush();
    expect((await source.listChildren(key('peA', ''))).map((c) => c.name)).toEqual(['old']);

    stop1();
    await flush(); // 退订 → 缓存失效

    const stop2 = source.watch(key('peA', ''), { onDelta: () => {} });
    const children = await source.listChildren(key('peA', ''));
    expect(children.map((c) => c.name)).toEqual(['new']);
    stop2();
  });

  it('重连后宿主在回调里 reload 能拿到重声明后的新清单（不是空、不是旧值）', async () => {
    const h = makeHarness();
    let round = 0;
    h.subscribe.mockImplementation(async (refs: DirRef[]): Promise<SubscribeResult> => {
      round += 1;
      const entries = round === 1 ? [dir('old')] : [dir('fresh')];
      return { snapshots: refs.map((target) => ({ target, entries })) };
    });
    const registry = createSubscriptionRegistry(h.port);
    const source = createAionTreeSource({ registry });
    const stop = source.watch(key('peA', ''), { onDelta: () => {} });
    await flush();
    expect((await source.listChildren(key('peA', ''))).map((c) => c.name)).toEqual(['old']);

    // 3c 的接法：在 registry 的 onReconnect 回调里对展开的目录调 reload → listChildren。
    // 用同一个 registry 的实例做回调目标 —— 这里直接模拟「重连后立刻取数」。
    source.notifyReconnect();
    const reloaded = await source.listChildren(key('peA', ''));
    expect(reloaded.map((c) => c.name)).toEqual(['fresh']);
    expect(h.subscribe).toHaveBeenCalledTimes(2);
    stop();
  });

  it('重连清掉已声明集合，下一次订阅把当前想订的全量重发', async () => {
    const h = makeHarness();
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(h.port) });
    // 根先订上 —— a 要可见（在 want 里）才会真发订阅。
    const stopRoot = source.watch(key('peA', ''), { onDelta: () => {} });
    const stop = source.watch(key('peA', 'a'), { onDelta: () => {} });
    await flush();
    expect(h.subscribe).toHaveBeenCalledTimes(1);
    expect(relsOf(h.subscribe, 0).toSorted()).toEqual(['', 'a']);

    source.notifyReconnect();
    await flush();

    expect(h.subscribe).toHaveBeenCalledTimes(2);
    expect(h.unsubscribe).not.toHaveBeenCalled();
    stop();
    stopRoot();
  });
});

describe('aionTreeSource — renameRef', () => {
  const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });

  it('把改名目录自身的身份换成新的', () => {
    const migrate = source.renameRef?.(key('peA', 'a'), key('peA', 'a2'));
    expect(migrate?.(key('peA', 'a'))).toBe(key('peA', 'a2'));
  });

  it('把子树内的 ref 一起迁到新前缀下', () => {
    const migrate = source.renameRef?.(key('peA', 'a'), key('peA', 'a2'));
    expect(migrate?.(key('peA', 'a/b'))).toBe(key('peA', 'a2/b'));
    expect(migrate?.(key('peA', 'a/b/c.ts'))).toBe(key('peA', 'a2/b/c.ts'));
  });

  it('子树外的 ref 原样返回（不是新身份）—— 包的契约要求', () => {
    const migrate = source.renameRef?.(key('peA', 'a'), key('peA', 'a2'));
    // 兄弟目录、父目录、另一个 pe 全部原样。
    expect(migrate?.(key('peA', 'ab'))).toBe(key('peA', 'ab'));
    expect(migrate?.(key('peA', ''))).toBe(key('peA', ''));
    expect(migrate?.(key('peB', 'a'))).toBe(key('peB', 'a'));
  });
});

describe('aionTreeSource — subtreeRefsOf', () => {
  const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });

  it('返回自身与整棵子树（含多层后代）', () => {
    // 桌面这边没有「全量索引」，所以这里给出的是宿主已知的身份集合。
    const known = [key('peA', ''), key('peA', 'a'), key('peA', 'a/b'), key('peA', 'a/b/c.ts'), key('peA', 'ab')];
    const refsOf = createAionTreeSource({
      registry: createSubscriptionRegistry(makeHarness().port),
      knownRefs: () => known,
    }).subtreeRefsOf;

    expect(refsOf?.(key('peA', 'a'))).toEqual([key('peA', 'a'), key('peA', 'a/b'), key('peA', 'a/b/c.ts')]);
  });

  it('**只算真后代**：`peA\\0abc` 不是 `peA\\0ab` 的子树（多列一个就把兄弟从树上抹掉）', () => {
    const known = [key('peA', 'ab'), key('peA', 'abc'), key('peA', 'abc/d.ts')];
    const refsOf = createAionTreeSource({
      registry: createSubscriptionRegistry(makeHarness().port),
      knownRefs: () => known,
    }).subtreeRefsOf;

    // 前缀不带分隔符的经典错法会把 `abc` 算成 `ab` 的子树 → 那个兄弟被清掉。
    expect(refsOf?.(key('peA', 'ab'))).toEqual([key('peA', 'ab')]);
  });

  it('不跨 pe：别的 pe 下的同名路径不算后代', () => {
    const known = [key('peA', 'a'), key('peB', 'a/b')];
    const refsOf = createAionTreeSource({
      registry: createSubscriptionRegistry(makeHarness().port),
      knownRefs: () => known,
    }).subtreeRefsOf;

    expect(refsOf?.(key('peA', 'a'))).toEqual([key('peA', 'a')]);
  });

  it('根子树含整个 pe，且不含别的 pe', () => {
    const known = [key('peA', ''), key('peA', 'a'), key('peB', 'a/b')];
    const refsOf = createAionTreeSource({
      registry: createSubscriptionRegistry(makeHarness().port),
      knownRefs: () => known,
    }).subtreeRefsOf;

    expect(refsOf?.(key('peA', ''))).toEqual([key('peA', ''), key('peA', 'a')]);
  });

  it('不给 knownRefs 时只返回自身（没有全量索引就不猜层级）', () => {
    expect(source.subtreeRefsOf?.(key('peA', 'a'))).toEqual([key('peA', 'a')]);
  });
});

describe('aionTreeSource — reveal', () => {
  it('返回祖先链（根在前，不含自身）', async () => {
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });

    await expect(source.reveal(key('peA', 'a/b/c.ts'))).resolves.toEqual([
      key('peA', ''),
      key('peA', 'a'),
      key('peA', 'a/b'),
    ]);
  });

  it('根的祖先链为空', async () => {
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });
    await expect(source.reveal(key('peA', ''))).resolves.toEqual([]);
  });
});

describe('aionTreeSource — search', () => {
  it('委托给搜索源，并把根原样透传', async () => {
    const search = vi.fn(async (): Promise<FileSearchHit<string>[]> => HIT);
    vi.mocked(createAionSearchSource).mockReturnValue({ search, cancel: vi.fn() });
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });

    const roots = [key('peA', '')];
    await expect(source.search?.('btn', roots)).resolves.toEqual(HIT);
    expect(search).toHaveBeenCalledWith('btn', roots);
  });

  it('取消入口与搜索源上的 cancel 是同一个', () => {
    const cancel = vi.fn();
    vi.mocked(createAionSearchSource).mockReturnValue({ search: vi.fn(), cancel });
    const created = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });
    created.cancelSearch();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('aionTreeSource — 类型契约', () => {
  it('整体形状满足包的 FileTreeSource<string>', () => {
    const source = createAionTreeSource({ registry: createSubscriptionRegistry(makeHarness().port) });
    const asSource: FileTreeSource<string> = source;
    expect(typeof asSource.listChildren).toBe('function');
    expect(typeof asSource.reveal).toBe('function');
  });
});

/** 编译期断言：桌面的 `Change` 能原样喂进 translateDelta（3 号接线的地基）。 */
type _DeltaWiring = Change extends { op: string } ? true : false;
const deltaWiring: _DeltaWiring = true;
void deltaWiring;
