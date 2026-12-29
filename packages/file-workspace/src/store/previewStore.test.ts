import { describe, expect, it, vi } from 'vitest';
import { createPreviewStore } from './previewStore';

const adapter = (overrides: Partial<Parameters<typeof createPreviewStore>[0]> = {}) =>
  ({
    read: vi.fn(async () => ({ content: 'hello', contentType: 'markdown' as const, metadata: { title: 'a.md' } })),
    save: vi.fn(async () => ({ kind: 'ok' as const })),
    ...overrides,
  }) as Parameters<typeof createPreviewStore>[0];

/** 可手动兑现的 promise，用于把 read 卡在飞行状态。 */
const deferred = <T>() => {
  const gate: { resolve?: (value: T) => void; reject?: (reason: Error) => void } = {};
  const promise = new Promise<T>((res, rej) => {
    gate.resolve = res;
    gate.reject = rej;
  });
  return {
    promise,
    resolve: (value: T) => gate.resolve?.(value),
    reject: (reason: Error) => gate.reject?.(reason),
  };
};

describe('预览状态', () => {
  it('打开文件后插入 tab 并聚焦', async () => {
    const store = createPreviewStore(adapter());
    await store.open('a.md');
    const state = store.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTabId).toBe('a.md');
    expect(state.tabs[0].status).toBe('ready');
  });

  it('重复打开同一文件复用 tab', async () => {
    const read = vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const }));
    const store = createPreviewStore(adapter({ read }));
    await store.open('a.md');
    await store.open('a.md');
    expect(store.getState().tabs).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('读取抛错时 tab 进入 error 态并带出原因', async () => {
    const store = createPreviewStore(
      adapter({
        read: vi.fn(async () => {
          throw new Error('boom');
        }),
      })
    );
    await store.open('a.md');
    expect(store.getState().tabs[0].status).toBe('error');
    expect(store.getState().tabs[0].errorDetail).toBe('boom');
  });

  it('编辑后 dirtyTabIds 包含该 tab', async () => {
    const store = createPreviewStore(adapter());
    await store.open('a.md');
    store.setContent('a.md', 'changed');
    expect(store.dirtyTabIds()).toEqual(['a.md']);
  });

  it('保存成功后 dirty 清空', async () => {
    const store = createPreviewStore(adapter());
    await store.open('a.md');
    store.setContent('a.md', 'changed');
    const outcome = await store.save('a.md');
    expect(outcome).toEqual({ kind: 'ok' });
    expect(store.dirtyTabIds()).toEqual([]);
  });

  it('保存成功后采用宿主回传的新 lastModified', async () => {
    const store = createPreviewStore(
      adapter({
        read: vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: { lastModified: 1 } })),
        save: vi.fn(async () => ({ kind: 'ok' as const, lastModified: 2 })),
      })
    );
    await store.open('a.md');
    await store.save('a.md');
    expect(store.getState().tabs[0].metadata.lastModified).toBe(2);
  });

  it('markSaved 清空 dirty 并采用宿主回传的新 lastModified', async () => {
    const store = createPreviewStore(
      adapter({
        read: vi.fn(async () => ({ content: 'x', contentType: 'markdown' as const, metadata: { lastModified: 1 } })),
      })
    );
    await store.open('a.md');
    store.setContent('a.md', 'changed');
    expect(store.dirtyTabIds()).toEqual(['a.md']);
    store.markSaved('a.md', 2);
    expect(store.dirtyTabIds()).toEqual([]);
    expect(store.getState().tabs[0].metadata.lastModified).toBe(2);
  });

  it('markSaved 对不存在的 tab 不报错', async () => {
    const store = createPreviewStore(adapter());
    await store.open('a.md');
    expect(() => store.markSaved('missing.md')).not.toThrow();
    expect(store.getState().tabs).toHaveLength(1);
  });

  it('读取期间 tab 被关闭则不会复活', async () => {
    const gate = deferred<{ content: string; contentType: 'markdown' }>();
    const store = createPreviewStore(adapter({ read: vi.fn(() => gate.promise) }));
    const opening = store.open('a.md');
    store.close('a.md');
    gate.resolve({ content: 'x', contentType: 'markdown' });
    await opening;
    expect(store.getState().tabs).toHaveLength(0);
    // activeTabId 不能悬空指向一个已经不存在的 tab。
    expect(store.getState().activeTabId).toBeNull();
  });

  it('读取抛错期间 tab 被关闭则不会复活', async () => {
    const gate = deferred<never>();
    const store = createPreviewStore(adapter({ read: vi.fn(() => gate.promise as never) }));
    const opening = store.open('a.md');
    store.close('a.md');
    gate.reject(new Error('boom'));
    await opening;
    expect(store.getState().tabs).toHaveLength(0);
    expect(store.getState().activeTabId).toBeNull();
  });

  it('被关闭后重开的 tab 不被上一次的读取覆盖', async () => {
    const stale = deferred<{ content: string; contentType: 'markdown' }>();
    // 第一次 read 卡住，第二次 read 立刻返回新内容。
    const read = vi
      .fn<() => Promise<{ content: string; contentType: 'markdown' }>>()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementationOnce(async () => ({ content: 'fresh', contentType: 'markdown' }));
    const store = createPreviewStore(adapter({ read }));
    const staleOpen = store.open('a.md');
    store.close('a.md');
    await store.open('a.md');
    // 上一次飞行中的 read 此刻才回来——不能覆盖重开后的内容。
    stale.resolve({ content: 'stale', contentType: 'markdown' });
    await staleOpen;
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().tabs[0].content).toBe('fresh');
  });

  it('关闭当前 tab 后激活相邻 tab', async () => {
    const store = createPreviewStore(adapter());
    await store.open('a');
    await store.open('b');
    store.switchTo('a');
    store.close('a');
    expect(store.getState().activeTabId).toBe('b');
  });
});

describe('对象型 ref', () => {
  it('idOf 注入后每个 ref 得到独立的 tab', async () => {
    const store = createPreviewStore<{ path: string }>(adapter(), (ref) => ref.path);
    await store.open({ path: 'a.ts' });
    await store.open({ path: 'b.ts' });
    expect(store.getState().tabs.map((t) => t.id)).toEqual(['a.ts', 'b.ts']);
  });
});
