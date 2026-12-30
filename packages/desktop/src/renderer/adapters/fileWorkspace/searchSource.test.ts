/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `searchSource` 的测试跑在**真的** searchStore 上（只把「往 WS 发请求」那一侧
 * 换成假的 port）—— 被 supersede 的语义正是 store 自己的语义，用 mock 掉 store
 * 就测不到「owner 变了」这件事本身。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// monitorTransport 会去建真的 WS 连接 —— 这里只留它在本模块里被用到的那一个
// 出口（adapter 用它确保搜索端口已就绪）。
vi.mock('@/renderer/pages/conversation/explorer/monitorTransport', () => ({
  initExplorerRuntime: vi.fn(),
}));

import {
  applySearchMatch,
  configureSearchStore,
  MENTION_SEARCH_OWNER,
  PANEL_SEARCH_OWNER,
  resetSearchStore,
  type SearchParams,
  type SearchPort,
  type SearchResult,
  startSearch,
} from '@/renderer/pages/conversation/explorer/search/searchStore';
import type { SearchHit } from '@/renderer/pages/conversation/explorer/search/searchModel';
import { peKey } from './peRef';
import { createAionSearchSource } from './searchSource';

type Call = { id: number; params: SearchParams; resolve: (r: SearchResult) => void; reject: (e: unknown) => void };

/** 假的搜索端口：把 `fs/search` 的请求记下来，终态由测试自己落。 */
function makePort() {
  const calls: Call[] = [];
  let nextId = 1;
  const cancel = vi.fn();
  const abandon = vi.fn();
  const port: SearchPort = {
    search: (params) => {
      const id = nextId++;
      let resolve!: (r: SearchResult) => void;
      let reject!: (e: unknown) => void;
      const result = new Promise<SearchResult>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      calls.push({ id, params, resolve, reject });
      return { id, result };
    },
    cancel,
    abandon,
  };
  return { port, calls, cancel, abandon };
}

const ROOTS = [peKey('pe1', '')];

const hit = (name: string, relativePath: string): SearchHit => ({ pe_id: 'pe1', relative_path: relativePath, name });

/** 推进定时器（防抖）+ 冲掉微任务，让 settle 走到观察者手里。 */
const flush = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  resetSearchStore();
});

describe('searchSource', () => {
  it('把流式命中收集到终态再 resolve', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    const promise = source.search('btn', ROOTS);
    await flush(200); // 防抖过去 → 真正发起 fs/search

    expect(calls).toHaveLength(1);
    expect(calls[0].params).toMatchObject({
      roots: [{ pe_id: 'pe1', relative_path: '' }],
      query: 'btn',
    });

    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });
    applySearchMatch({
      search_id: calls[0].id,
      matches: [hit('iconbtn.tsx', 'src/iconbtn.tsx')],
    });

    calls[0].resolve({ limit_reached: false, total: 2 });
    const hits = await promise;

    expect(hits.map((h) => h.name)).toEqual(['btn.tsx', 'iconbtn.tsx']);
    expect(hits.map((h) => h.ref)).toEqual([peKey('pe1', 'src/btn.tsx'), peKey('pe1', 'src/iconbtn.tsx')]);
    // 命中行的图标是桌面既有的文件类型图标组件（vscode-icons 图标集是桌面的）。
    // 这里只断言「带了图标」—— 图标集的内容是桌面 `FileTypeIcon` 的职责，它
    // 已有自己的测试。
    expect(hits[0].icon).toBeTruthy();
    expect((hits[0].icon as { type: { name?: string } }).type?.name).toBe('FileTypeIcon');
    // 次级标签是 `PE · 相对路径`（PE 名未注入时退化成纯路径）。
    expect(hits[0].detail).toBe('src/btn.tsx');
  });

  it('次级标签走 peLabeledPath（注入了 PE 名时是 `PE · 相对路径`）', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource({ getPeNames: () => ({ pe1: '项目A' }) });

    const promise = source.search('btn', ROOTS);
    await flush(200);
    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });
    calls[0].resolve({ limit_reached: false, total: 1 });
    const hits = await promise;

    expect(hits[0].detail).toBe('项目A · src/btn.tsx');
  });

  it('被 @-mention supersede 时 resolve 掉，不挂住', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    let settled: { hits: { name: string }[] } | undefined;
    let failed: unknown;
    const promise = source.search('btn', ROOTS).then(
      (hits) => {
        settled = { hits };
      },
      (error) => {
        failed = error;
      }
    );

    await flush(200);
    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });

    // @-mention 那条皮肤抢走共享的流 —— 桌面的后端**不会**给我们这一轮发终态。
    startSearch(MENTION_SEARCH_OWNER, [{ pe_id: 'pe1', relative_path: '' }], 'btn');
    await flush();

    // 关键：Promise 必须落定（否则包的搜索框永久卡在「搜索中…」）。
    expect(failed).toBeUndefined();
    expect(settled).toBeDefined();
    expect(settled?.hits.map((h) => h.name)).toEqual(['btn.tsx']);
    await promise;
  });

  it('复用桌面的前端排序（rankSearchHits）', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    const promise = source.search('btn', ROOTS);
    await flush(200);

    // 两批到达，第二批里的命中评分更高 —— 累积顺序与排名顺序不同，
    // 排序必须由 rankSearchHits 决定（而不是「谁先到谁在前」）。
    applySearchMatch({
      search_id: calls[0].id,
      matches: [hit('iconbtn.tsx', 'src/iconbtn.tsx'), hit('zzz.tsx', 'btn/zzz.tsx')],
    });
    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });

    calls[0].resolve({ limit_reached: false, total: 3 });
    const hits = await promise;

    // btn.tsx（词干精确命中 350）> iconbtn.tsx（名字包含 200）> zzz.tsx（路径前缀 100）
    expect(hits.map((h) => h.name)).toEqual(['btn.tsx', 'iconbtn.tsx', 'zzz.tsx']);
  });

  it('limitReached 透传', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    const promise = source.search('btn', ROOTS);
    await flush(200);
    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });
    calls[0].resolve({ limit_reached: true, total: 99 });
    const hits = await promise;

    expect(hits).toHaveLength(1);
    expect(hits[0].limitReached).toBe(true);
  });

  it('终态是 error 时 reject（而不是永远挂着）', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    const promise = source.search('btn', ROOTS);
    await flush(200);
    calls[0].reject(new Error('provider_unavailable'));

    await expect(promise).rejects.toThrow('provider_unavailable');
  });

  it('cancel 掉当前这一轮：Promise 落定且后端收到取消', async () => {
    const { port, cancel } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    const promise = source.search('btn', ROOTS);
    await flush(200);
    source.cancel();

    await expect(promise).resolves.toEqual([]);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('防抖期内 cancel 不碰别人的流（还没发起时不能替它取消）', async () => {
    const { port, calls, cancel } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();
    // 站上先有一条属于面板 owner 的流（模拟旧路径 / 另一轮）。
    startSearch(PANEL_SEARCH_OWNER, [{ pe_id: 'pe1', relative_path: '' }], 'other');
    expect(calls).toHaveLength(1);

    const promise = source.search('btn', ROOTS);
    // 防抖窗口内，自己的 search 还没发起。
    await flush(50);
    source.cancel();
    await expect(promise).resolves.toEqual([]);

    expect(cancel).not.toHaveBeenCalled();
  });

  it('被自己下一轮搜索顶掉：上一轮的 Promise 也落定且值为空数组（不挂住、不串旧命中）', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    let firstSettled: 'pending' | 'resolved' | 'rejected' = 'pending';
    let firstValue: unknown;
    void source.search('bt', ROOTS).then(
      (hits) => {
        firstSettled = 'resolved';
        firstValue = hits;
      },
      () => {
        firstSettled = 'rejected';
      }
    );

    await flush(200);
    expect(firstSettled).toBe('pending'); // 正常在途 → 还没落定
    applySearchMatch({ search_id: calls[0].id, matches: [hit('btn.tsx', 'src/btn.tsx')] });

    // 第二轮把第一轮顶掉（后端不给第一轮发终态）。
    const second = source.search('btn', ROOTS);
    await flush();

    // 关键：上一轮的 Promise 也落定了（否则包里的搜索框永久卡住）。
    expect(firstSettled).not.toBe('pending');
    expect(firstValue).toEqual([]);

    await flush(200);
    calls[1].resolve({ limit_reached: false, total: 0 });
    await expect(second).resolves.toBeDefined();
  });

  it('防抖：150ms 内多次调用只发一次 fs/search，且只有最后一轮的 query', async () => {
    const { port, calls } = makePort();
    configureSearchStore(port);
    const source = createAionSearchSource();

    void source.search('b', ROOTS);
    void source.search('bt', ROOTS);
    await flush(149);
    expect(calls).toHaveLength(0); // 还没到防抖窗口
    void source.search('btn', ROOTS);
    await flush(200);

    expect(calls).toHaveLength(1);
    expect(calls[0].params.query).toBe('btn');
  });
});
