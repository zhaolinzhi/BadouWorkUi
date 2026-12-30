/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The explorer's WS runtime (monitorTransport) caches its MonitorClient as a
 * module singleton and wires the store's subscribe/unsubscribe port only when
 * that singleton is first created. `resetExplorerStore()` (run on account
 * switch) nulls the store's port — so unless the runtime singleton is dropped
 * alongside it, every later `initExplorerRuntime()` short-circuits, the port
 * stays null, and the tree receives no directory listings (root visible, files
 * missing). These tests pin the invariant the reset exists to keep.
 *
 * The observable symptom is the store's own warning line — reconcile has no
 * port to talk through — so that is what the assertions watch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getExplorerInternalsForTest,
  openProject,
  resetExplorerStore,
} from '@/renderer/pages/conversation/explorer/explorerStore';
import {
  initExplorerRuntime,
  onExplorerRuntimeReset,
  resetExplorerRuntime,
} from '@/renderer/pages/conversation/explorer/monitorTransport';
import {
  createSubscriptionRegistry,
  getActiveSubscriptionRegistry,
  setActiveSubscriptionRegistry,
} from '@/renderer/adapters/fileWorkspace/transport/subscriptionRegistry';

vi.mock('@/common/adapter/httpBridge', () => ({
  wsSend: vi.fn(() => true),
  wsEmitter: () => ({ on: () => () => {} }),
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  usePreviewContext: () => ({ openPreview: () => {} }),
}));

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const roots = [{ pe_id: 'pe1', title: 'app' }];

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetExplorerStore();
  resetExplorerRuntime();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
});

/** Reconcile warning appears only when the store has no wired port. */
const reconcileWasSkipped = (): boolean =>
  warnSpy.mock.calls.some(([message]) => typeof message === 'string' && message.includes('reconcile skipped'));

describe('initExplorerRuntime / resetExplorerRuntime', () => {
  it('wires the store port on first init', async () => {
    initExplorerRuntime();
    openProject('proj1', roots);
    await flushMicrotasks();

    expect(reconcileWasSkipped()).toBe(false);
  });

  it('returns the cached client and skips re-wiring when not reset', () => {
    const first = initExplorerRuntime();
    const second = initExplorerRuntime();

    expect(second).toBe(first);
  });

  it('re-wires the store after a reset — the account-switch path', async () => {
    initExplorerRuntime();
    // Account switch: the store is cleared, and so must be the runtime.
    resetExplorerStore();
    resetExplorerRuntime();
    warnSpy.mockClear();

    openProject('proj2', roots);
    await flushMicrotasks();

    expect(reconcileWasSkipped()).toBe(true); // nothing wired yet

    initExplorerRuntime();
    warnSpy.mockClear();

    openProject('proj2', roots);
    await flushMicrotasks();

    expect(reconcileWasSkipped()).toBe(false);
  });

  it('leaves the port dead without the runtime reset (the original bug)', async () => {
    initExplorerRuntime();
    resetExplorerStore();
    // No resetExplorerRuntime(): init short-circuits and never re-wires.
    initExplorerRuntime();
    warnSpy.mockClear();

    openProject('proj2', roots);
    await flushMicrotasks();

    expect(reconcileWasSkipped()).toBe(true);
    expect(getExplorerInternalsForTest().cacheKeys).toEqual([]);
  });

  it('重置运行时摘掉挂载的订阅注册器，并通知清理监听（包侧树 store 不连带泄漏）', () => {
    const registry = createSubscriptionRegistry({
      subscribe: async () => ({ snapshots: [] }),
      unsubscribe: () => {},
    });
    setActiveSubscriptionRegistry(registry);
    const listener = vi.fn();
    const off = onExplorerRuntimeReset(listener);
    try {
      resetExplorerRuntime();
      expect(getActiveSubscriptionRegistry()).toBeNull();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      off();
    }
  });
});
