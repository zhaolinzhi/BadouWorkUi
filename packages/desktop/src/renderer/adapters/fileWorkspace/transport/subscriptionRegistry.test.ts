/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

import type { Change, DirRef, Entry } from '../../../pages/conversation/explorer/explorerModel';
import { peKey } from '../../../pages/conversation/explorer/explorerModel';
import type { MonitorPort } from '../../../pages/conversation/explorer/explorerStore';
import type { SubscribeResult, SubscriptionPort } from './subscriptionRegistry';
import {
  applyActiveSubscriptionNotification,
  createSubscriptionRegistry,
  notifyActiveSubscriptionReconnect,
  setActiveSubscriptionRegistry,
} from './subscriptionRegistry';

/**
 * 编译期守住一条契约：registry 的端口与桌面 `explorerStore` 的 `MonitorPort`
 * **同形** —— 这样 3c 接线时 `monitorTransport` 里现成的那个端口对象可以直接喂进来，
 * 不用再造一份。字段若变得不兼容（例如快照形状变了），这里直接报类型错。
 */
type PortFitsMonitorPort = MonitorPort extends SubscriptionPort
  ? SubscriptionPort extends MonitorPort
    ? true
    : false
  : false;
const portShapeIsCompatible: PortFitsMonitorPort = true;
void portShapeIsCompatible;

/**
 * 把这一 tick 的微任务（含订阅响应与它的 `.then`）跑干净。
 *
 * 用宏任务边界而不是连着 await 若干次微任务：微任务队列里排着的
 * 「reconcile → subscribe → then」整条链一定在下一个宏任务之前跑完。
 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const dir = (name: string): Entry => ({ name, kind: 'dir' });

type Harness = {
  port: SubscriptionPort;
  subscribe: ReturnType<typeof vi.fn>;
  unsubscribe: ReturnType<typeof vi.fn>;
};

const makeHarness = (impl?: (refs: DirRef[]) => Promise<SubscribeResult>): Harness => {
  const subscribe = vi.fn(impl ?? (async (): Promise<SubscribeResult> => ({ snapshots: [] })));
  const unsubscribe = vi.fn();
  return { port: { subscribe, unsubscribe }, subscribe, unsubscribe };
};

const rels = (refs: DirRef[]): string[] => refs.map((r) => r.relative_path);

describe('subscriptionRegistry', () => {
  it('同一 tick 内的多次订阅合并成一次批量请求，targets 顺序与订阅顺序一致', async () => {
    const { port, subscribe } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    registry.watch(peKey('peA', 'src'), {});

    await flush();

    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(rels(subscribe.mock.calls[0][0])).toEqual(['', 'src']);
  });

  it('折叠父目录后，子目录的订阅被退掉（祖先可见性 / want 语义）', async () => {
    const { port, subscribe, unsubscribe } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    const stopA = registry.watch(peKey('peA', 'a'), {});
    registry.watch(peKey('peA', 'a/b'), {});

    await flush();
    expect(rels(subscribe.mock.calls[0][0])).toEqual(['', 'a', 'a/b']);

    // 折叠 a：包只会退订 a 自己，a/b 的退订必须由这一层补上。
    stopA();

    await flush();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(rels(unsubscribe.mock.calls[0][0])).toEqual(['a', 'a/b']);
    expect(registry.getSubscribedForTest()).toEqual([peKey('peA', '')]);
  });

  it('祖先被折叠后，子目录残留的推送被丢弃（通知侧再过滤一次）', async () => {
    const { port } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    const onDelta = vi.fn();
    registry.watch(peKey('peA', ''), {});
    const stopA = registry.watch(peKey('peA', 'a'), {});
    // a/b 自己的订阅还在（包的 collapse 只退订被折叠的那一个），但它已经不可见。
    registry.watch(peKey('peA', 'a/b'), { onDelta });
    await flush();

    stopA();
    await flush();

    // 后端为 a/b 补推的最后一条增量必须落掉 —— 它已不在 want 里。
    registry.applyDelta({ pe_id: 'peA', relative_path: 'a/b' }, [{ op: 'added', name: 'x.ts', kind: 'file' }]);
    expect(onDelta).not.toHaveBeenCalled();
  });

  it('订阅失败时该目录被回滚出已订阅集，下一轮 reconcile 会重订（不留永久假声明）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { port, subscribe } = makeHarness(async () => {
      throw new Error('socket down');
    });
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});

    await flush();
    expect(registry.getSubscribedForTest()).toEqual([]);

    // 失败的那次不会自己重试，但下一次 reconcile 会把它重新带上 —— 这正是
    // 「回滚」的意义：目录没有永久假声明。
    registry.watch(peKey('peA', 'src'), {});

    await flush();
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(rels(subscribe.mock.calls[1][0])).toEqual(['', 'src']);
    warn.mockRestore();
  });

  it('在途订阅回来时它已不是 want，残留快照被丢弃', async () => {
    let resolve!: (result: SubscribeResult) => void;
    const { port } = makeHarness(
      () =>
        new Promise<SubscribeResult>((res) => {
          resolve = res;
        })
    );
    const registry = createSubscriptionRegistry(port);

    const stop = registry.watch(peKey('peA', ''), {});
    await flush();

    // 请求在飞的时候目录被折叠了。
    stop();
    await flush();

    resolve({
      snapshots: [{ target: { pe_id: 'peA', relative_path: '' }, entries: [dir('stale')] }],
    });
    await flush();

    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();
  });

  it('重连后清空已声明集合并全量重新声明当前想订阅的目录', async () => {
    const { port, subscribe, unsubscribe } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    registry.watch(peKey('peA', 'a'), {});
    await flush();
    expect(subscribe).toHaveBeenCalledTimes(1);

    registry.onReconnect();
    await flush();

    // 连接换了一条 → 之前的声明全作废 → 整批重新声明（不退订：旧连接已经没了）。
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(rels(subscribe.mock.calls[1][0])).toEqual(['', 'a']);
  });

  it('增量只投给对应目录的订阅方；已退订目录的推送被丢弃', async () => {
    const { port } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    const onDeltaA = vi.fn();
    const onDeltaB = vi.fn();
    registry.watch(peKey('peA', ''), {});
    const stopB = registry.watch(peKey('peA', 'b'), { onDelta: onDeltaB });
    registry.watch(peKey('peA', 'a'), { onDelta: onDeltaA });
    await flush();

    const changes: Change[] = [{ op: 'added', name: 'x.ts', kind: 'file' }];
    registry.applyDelta({ pe_id: 'peA', relative_path: 'a' }, changes);

    expect(onDeltaA).toHaveBeenCalledTimes(1);
    expect(onDeltaA).toHaveBeenCalledWith({ pe_id: 'peA', relative_path: 'a' }, changes);
    expect(onDeltaB).not.toHaveBeenCalled();

    // 退订 b 之后，后端补推的 b 的增量要落掉。
    stopB();
    await flush();
    registry.applyDelta({ pe_id: 'peA', relative_path: 'b' }, changes);
    expect(onDeltaB).not.toHaveBeenCalled();
  });

  it('订阅响应里的清单落到快照缓存，供 listChildren 直接取用', async () => {
    const { port } = makeHarness(
      async (refs: DirRef[]): Promise<SubscribeResult> => ({
        snapshots: refs.map((r) => ({ target: r, entries: [dir('child')] })),
      })
    );
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    registry.watch(peKey('peA', 'a'), {});

    await flush();
    expect(registry.getSnapshot(peKey('peA', 'a'))).toEqual([dir('child')]);
  });

  it('fs/delta 同步更新快照缓存（后续 getSnapshot / settle 拿到的是最新清单）', async () => {
    const { port } = makeHarness(async (refs) => ({
      snapshots: refs.map((target) => ({ target, entries: [dir('a'), { name: 'old.ts', kind: 'file' as const }] })),
    }));
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    await flush();

    registry.applyDelta({ pe_id: 'peA', relative_path: '' }, [
      { op: 'added', name: 'new.ts', kind: 'file' },
      { op: 'removed', name: 'old.ts' },
      { op: 'renamed', from: 'a', to: 'a2' },
    ]);

    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('a2'), { name: 'new.ts', kind: 'file' }]);
  });

  it('退订后快照缓存失效：折叠再展开等新订阅响应，不命中旧快照', async () => {
    let round = 0;
    const { port, subscribe } = makeHarness(async (refs) => {
      round += 1;
      const entries = [dir(round === 1 ? 'old' : 'new')];
      return { snapshots: refs.map((target) => ({ target, entries })) };
    });
    const registry = createSubscriptionRegistry(port);

    const stop1 = registry.watch(peKey('peA', ''), {});
    await flush();
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('old')]);

    stop1();
    await flush();
    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();

    registry.watch(peKey('peA', ''), {});
    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();
    await registry.settle(peKey('peA', ''));
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('new')]);
  });

  it('重连清空快照缓存；在 onReconnect 回调里立刻 settle 能等到重声明后的响应', async () => {
    let round = 0;
    const { port, subscribe } = makeHarness(async (refs) => {
      round += 1;
      const entries = [dir(round === 1 ? 'old' : 'fresh')];
      return { snapshots: refs.map((target) => ({ target, entries })) };
    });
    let registry!: ReturnType<typeof createSubscriptionRegistry>;
    let settleInside: Promise<void> | null = null;
    registry = createSubscriptionRegistry(port, {
      onReconnect: () => {
        settleInside = registry.settle(peKey('peA', ''));
      },
    });

    registry.watch(peKey('peA', ''), {});
    await flush();
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('old')]);

    registry.onReconnect();
    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();
    await settleInside;

    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('fresh')]);
  });

  it('旧在途请求落定时不删新请求的 inFlight，且旧响应不覆盖新快照', async () => {
    let resolveFirst!: (result: SubscribeResult) => void;
    let resolveSecond!: (result: SubscribeResult) => void;
    let call = 0;
    const subscribe = vi.fn(
      () =>
        new Promise<SubscribeResult>((resolve) => {
          call += 1;
          if (call === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        })
    );
    const registry = createSubscriptionRegistry({ subscribe, unsubscribe: vi.fn() });
    const root = { pe_id: 'peA', relative_path: '' };

    registry.watch(peKey('peA', ''), {});
    await flush();
    registry.watch(peKey('peA', ''), {}); // 同一目录多路订阅不会重复请求
    await flush();
    expect(subscribe).toHaveBeenCalledTimes(1);

    // 快速折叠再展开 / 重连：第二路请求在飞。
    registry.onReconnect();
    await flush();
    expect(subscribe).toHaveBeenCalledTimes(2);

    // 旧请求先落定：它的清单不应覆盖缓存，也不应删掉新请求的 inFlight。
    resolveFirst({ snapshots: [{ target: root, entries: [dir('stale')] }] });
    await flush();
    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();

    let settled = false;
    const waiting = registry.settle(peKey('peA', '')).then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);

    resolveSecond({ snapshots: [{ target: root, entries: [dir('fresh')] }] });
    await waiting;
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('fresh')]);
  });

  it('fs/snapshot 更新缓存并通知 onSnapshot；连接状态转发给所有订阅方（含断线时新加的）', async () => {
    const { port } = makeHarness();
    const registry = createSubscriptionRegistry(port);
    const onSnapshot = vi.fn();
    const onStatusBefore = vi.fn();
    registry.watch(peKey('peA', ''), { onSnapshot, onStatus: onStatusBefore });
    await flush();

    registry.notifyConnectionStatus('disconnected');
    expect(onStatusBefore).toHaveBeenCalledWith('disconnected');

    // 断线期间新挂的订阅方立刻收到当前状态。
    const onStatusAfter = vi.fn();
    registry.watch(peKey('peA', 'a'), { onStatus: onStatusAfter });
    expect(onStatusAfter).toHaveBeenCalledWith('disconnected');

    registry.applySnapshot({ pe_id: 'peA', relative_path: '' }, [dir('fresh')]);
    expect(onSnapshot).toHaveBeenCalledWith({ pe_id: 'peA', relative_path: '' }, [dir('fresh')]);
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual([dir('fresh')]);

    registry.onReconnect();
    expect(onStatusBefore).toHaveBeenLastCalledWith('connected');
    expect(onStatusAfter).toHaveBeenLastCalledWith('connected');
  });

  it('祖先没展开的目录不订阅（want 语义要求整条祖先链都在）', async () => {
    const { port, subscribe } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    // 只订 a/b，根与 a 都没展开 → a/b 不可见 → 不该发订阅请求。
    registry.watch(peKey('peA', 'a/b'), {});

    await flush();
    expect(subscribe).not.toHaveBeenCalled();

    // 祖先补上后，它才进入 want。
    registry.watch(peKey('peA', ''), {});
    registry.watch(peKey('peA', 'a'), {});

    await flush();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(rels(subscribe.mock.calls[0][0]).toSorted()).toEqual(['', 'a', 'a/b']);
  });

  it('isWanted 区分「祖先被折叠」与「祖先还没订过」（source 层据此决定要不要自己补请求）', async () => {
    const { port } = makeHarness();
    const registry = createSubscriptionRegistry(port);

    // 只订了 a/b：b 不在 want 里（根与 a 都没订）——但这是「还没订」，不是「被折叠」。
    registry.watch(peKey('peA', 'a/b'), {});
    expect(registry.isWanted(peKey('peA', 'a/b'))).toBe(false);

    // 祖先补齐 → 它进 want。
    const stopRoot = registry.watch(peKey('peA', ''), {});
    const stopA = registry.watch(peKey('peA', 'a'), {});
    expect(registry.isWanted(peKey('peA', 'a/b'))).toBe(true);

    // 折叠 a → 它掉出 want（这才是 source 层要补请求的那一种）。
    stopA();
    expect(registry.isWanted(peKey('peA', 'a/b'))).toBe(false);

    stopRoot();
  });

  it('settle 等的是这次订阅的响应（未落定前 getSnapshot 还是 undefined）', async () => {
    const entries: Entry[] = [{ name: 'x.ts', kind: 'file' }];
    const { port } = makeHarness(async (refs) => ({
      snapshots: refs.map((target) => ({ target, entries })),
    }));
    const registry = createSubscriptionRegistry(port);

    registry.watch(peKey('peA', ''), {});
    // 不等 flush：响应还没回来，缓存里没有。
    expect(registry.getSnapshot(peKey('peA', ''))).toBeUndefined();
    await registry.settle(peKey('peA', ''));
    expect(registry.getSnapshot(peKey('peA', ''))).toEqual(entries);
  });

  it('fetchListing 直接取清单：不进快照缓存、退掉临时订阅、失败按空数组', async () => {
    const entries: Entry[] = [{ name: 'x.ts', kind: 'file' }];
    const { port, unsubscribe } = makeHarness(async (refs) => ({
      snapshots: refs.map((target) => ({ target, entries })),
    }));
    const registry = createSubscriptionRegistry(port);

    await expect(registry.fetchListing(peKey('peA', 'a/b'))).resolves.toEqual(entries);
    expect(registry.getSnapshot(peKey('peA', 'a/b'))).toBeUndefined();
    // 一次性请求：取完就退，后端不留订阅。
    expect(rels(unsubscribe.mock.calls[0][0])).toEqual(['a/b']);

    const failing = createSubscriptionRegistry({
      subscribe: async () => {
        throw new Error('down');
      },
      unsubscribe: vi.fn(),
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(failing.fetchListing(peKey('peA', 'a'))).resolves.toEqual([]);
    warn.mockRestore();
  });

  it('模块级桥把通知与重连转给当前挂载的注册器', async () => {
    const { port, subscribe } = makeHarness();
    const registry = createSubscriptionRegistry(port);
    const onDelta = vi.fn();
    registry.watch(peKey('peA', ''), {});
    registry.watch(peKey('peA', 'a'), { onDelta });
    await flush();

    setActiveSubscriptionRegistry(registry);
    try {
      applyActiveSubscriptionNotification('fs/delta', {
        target: { pe_id: 'peA', relative_path: 'a' },
        changes: [{ op: 'added', name: 'x.ts', kind: 'file' }],
      });
      expect(onDelta).toHaveBeenCalledTimes(1);

      // 未知 method 静默忽略（与 applyMonitorNotification 同款）。
      expect(() => applyActiveSubscriptionNotification('fs/searchMatch', {})).not.toThrow();

      notifyActiveSubscriptionReconnect();
      await flush();
      expect(subscribe).toHaveBeenCalledTimes(2);
    } finally {
      setActiveSubscriptionRegistry(null);
    }
  });
});
