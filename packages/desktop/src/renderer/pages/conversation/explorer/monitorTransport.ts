/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Binds the MonitorClient + explorer store to the shared WS singleton
 * (`httpBridge`). This is the thin production wiring — the pairing/store logic
 * it connects is covered by unit tests; the live socket path is exercised by
 * end-to-end integration against a running aioncore backend.
 */

import { wsEmitter, wsSend } from '@/common/adapter/httpBridge';

import {
  applyActiveSubscriptionNotification,
  notifyActiveSubscriptionReconnect,
  resetActiveSubscriptionRegistry,
} from '../../../adapters/fileWorkspace/transport/subscriptionRegistry';
import { refToKey, type Change, type DirRef, type Entry } from './explorerModel';
import type { SubscribeResult } from './explorerStore';
import { applyMonitorNotification, configureExplorerStore, onReconnect } from './explorerStore';
import {
  configurePreviewWatch,
  notifyPreviewWatchChange,
  type PreviewChangeSignal,
} from '../Preview/context/previewWatchStore';
import type { MonitorTransport } from './monitorClient';
import { MonitorClient } from './monitorClient';
import {
  applySearchMatch,
  configureSearchStore,
  type SearchMatchParams,
  type SearchResult,
} from './search/searchStore';

const FS_EVENT = 'fs';
const RECONNECT_EVENT = 'realtime.reconnected';

/** Transport over the WS singleton: `fs` event族 in, `wsSend('fs', …)` out. */
export function createWsMonitorTransport(): MonitorTransport {
  return {
    send: (frame) => wsSend(FS_EVENT, frame),
    onFrame: (cb) => wsEmitter<unknown>(FS_EVENT).on(cb),
    onReconnect: (cb) => wsEmitter(RECONNECT_EVENT).on(cb),
  };
}

type MonitorRequestResult = { snapshots: Array<{ target: DirRef; entries: Entry[] }> };

/**
 * One connection, one notification dispatcher: `fs/searchMatch` feeds the search
 * store; everything else (`fs/snapshot` | `fs/delta`) feeds the explorer store.
 * Exported so the routing (search vs explorer isolation) is unit-tested directly
 * rather than through a closure.
 */
export const dispatchMonitorNotification = (method: string, params: unknown): void => {
  if (method === 'fs/searchMatch') {
    applySearchMatch(params as SearchMatchParams);
    return;
  }

  applyMonitorNotification(method, params);
  // 包的树适配层（阶段 3c 起）也挂在这条通知线上：fs/delta 与 fs/snapshot 转给它。
  applyActiveSubscriptionNotification(method, params);

  // Fan out directory changes to the preview panel as well.
  //
  // The panel subscribes to the directories holding its open files, which the
  // explorer may or may not also be watching — the backend folds duplicate
  // subscriptions into one watch, so both get the same delta over this one
  // connection and it has to reach both consumers. Routing rather than a second
  // connection: a `fs/delta` here is already the notification the panel needs.
  if (method === 'fs/delta') {
    const delta = params as { target?: DirRef; changes?: Change[] } | undefined;
    if (delta?.target) {
      const signal = classifyDelta(delta.changes ?? []);
      if (signal) notifyPreviewWatchChange(refToKey(delta.target), signal);
    }
    return;
  }

  // A `fs/snapshot` NOTIFICATION is not the initial listing — that arrives in the
  // subscribe response and never comes through here. It only appears after the kernel
  // dropped events and the backend rescanned instead, which the backend now marks
  // (`reason: 'overflow'`).
  //
  // Reacting conservatively is the only correct option: a rescan *replaces* the
  // per-file deltas coalesced into its debounce window rather than accompanying them,
  // so the changes it stands for are gone, not pending. The listing it carries has no
  // modification times, so there is no way to narrow it to the files that changed.
  //
  // The marker is treated as confirmation rather than as the test. A snapshot can only
  // reach this fan-out from an overflow rescan (verified in aioncore: the subscribe
  // reply is returned to its caller and never dispatched as a notification), so
  // requiring `reason` would make a backend that predates the marker fail silently —
  // exactly the failure this change exists to remove.
  if (method === 'fs/snapshot') {
    const snapshot = params as { target?: DirRef } | undefined;
    if (snapshot?.target) {
      notifyPreviewWatchChange(refToKey(snapshot.target), { kind: 'directory', reason: 'overflow' });
    }
  }
};

/**
 * Decide what a delta tells the preview panel, or `null` when it tells it nothing.
 *
 * `modified` is the only op that says an open document is now stale; additions,
 * removals and renames change the listing, which is the explorer's concern. So the
 * precise answer is the modified names — but only when every op was understood.
 *
 * An op this build does not recognise means the backend has moved ahead, and it may
 * well be the one carrying "this file's contents changed". Dropping it would look
 * identical to "nothing relevant happened", which is how the `modified` op itself went
 * unnoticed here for five blocks of work. Falling back to the whole directory costs a
 * few unnecessary re-reads and cannot cost a silently stale document.
 *
 * Returning `null` rather than a third "nothing to report" variant keeps that state out
 * of the signal type: a caller with nothing to say says nothing, so no listener has to
 * decide what an empty report means.
 */
const classifyDelta = (changes: readonly Change[]): PreviewChangeSignal | null => {
  const names: string[] = [];
  let unknown = false;

  for (const change of changes) {
    switch (change.op) {
      case 'modified':
        names.push(change.name);
        break;
      case 'added':
      case 'removed':
      case 'renamed':
        break;
      default:
        unknown = true;
        break;
    }
  }

  if (unknown) return { kind: 'directory', reason: 'unknown-op' };
  if (names.length === 0) return null;
  return { kind: 'files', names: names as [string, ...string[]] };
};

let client: MonitorClient | null = null;

/** 运行时被重置（切账号）时要清掉的东西：例如按项目建的树 store 缓存。 */
const resetListeners = new Set<() => void>();

/** 注册「运行时重置」回调；返回解注册函数。 */
export function onExplorerRuntimeReset(listener: () => void): () => void {
  resetListeners.add(listener);
  return () => resetListeners.delete(listener);
}

/**
 * Drop the shared client so the next `initExplorerRuntime` re-wires the store.
 *
 * Called on account switch: `resetExplorerStore()` clears the store's port,
 * but this module keeps the client as a singleton — without this reset the
 * next `initExplorerRuntime()` short-circuits on `if (client) return client`
 * and never re-runs `configureExplorerStore`, so the port stays null and no
 * subscription is ever sent (the tree keeps its root but no files).
 */
export function resetExplorerRuntime(): void {
  client = null;
  resetActiveSubscriptionRegistry();
  for (const listener of resetListeners) listener();
}

/**
 * Wire the explorer runtime once: MonitorClient over the WS transport, store
 * notifications + reconnect, and the store's subscribe/unsubscribe port. Safe to
 * call repeatedly (idempotent). Returns the shared client.
 */
export function initExplorerRuntime(): MonitorClient {
  if (client) return client;

  const transport = createWsMonitorTransport();
  const monitor = new MonitorClient({
    transport,
    onNotification: dispatchMonitorNotification,
    onReconnect: () => {
      onReconnect();
      notifyActiveSubscriptionReconnect();
    },
  });
  client = monitor;

  configureExplorerStore({
    subscribe: async (refs: DirRef[]): Promise<SubscribeResult> => {
      const result = (await monitor.request('fs/subscribe', { targets: refs })) as MonitorRequestResult;
      return { snapshots: result.snapshots };
    },
    unsubscribe: (refs: DirRef[]): void => {
      monitor.notify('fs/unsubscribe', { targets: refs });
    },
  });

  // The preview panel subscribes on its own behalf over this same client. It needs
  // its own subscriptions because the explorer's track what is expanded on screen
  // and drop on collapse, while a preview tab stays open regardless.
  configurePreviewWatch({
    subscribe: (refs: DirRef[]) => monitor.request('fs/subscribe', { targets: refs }),
    unsubscribe: (refs: DirRef[]): void => {
      monitor.notify('fs/unsubscribe', { targets: refs });
    },
  });

  configureSearchStore({
    search: (params) => {
      const { id, result } = monitor.requestWithId('fs/search', params);
      return { id, result: result as Promise<SearchResult> };
    },
    cancel: (searchId): void => {
      monitor.notify('fs/searchCancel', { search_id: searchId });
    },
    abandon: (searchId): void => {
      monitor.abandon(searchId);
    },
  });

  return monitor;
}
