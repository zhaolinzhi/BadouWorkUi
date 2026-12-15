/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Once the window is created before the backend finishes starting, the
 * preload runs with the port still unset: `__backendPort` is injected as `0`.
 *
 * These tests pin the startup-phase behaviour that the early-window change
 * depends on — a desktop renderer with no known port yet must never be
 * mistaken for the WebUI browser mode (which routes requests same-origin),
 * and it must resolve the real port once the backend publishes it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  __resetBackendPortForTests,
  getBackendPort,
  getBaseUrl,
  isWebUiBrowserMode,
  setBackendPort,
} from '@/common/adapter/httpBridge';

type WindowWithPreload = Window & { __backendPort?: number; electronAPI?: unknown };

/**
 * Install the properties the Electron preload provides. `electronAPI` is the
 * marker that identifies a desktop renderer; `__backendPort` is what it
 * injects — `0` when the backend has not reported its port yet.
 */
function installDesktopPreload(port: number): void {
  Object.defineProperty(window, '__backendPort', { value: port, configurable: true, writable: true });
  Object.defineProperty(window, 'electronAPI', { value: {}, configurable: true, writable: true });
}

beforeEach(() => {
  __resetBackendPortForTests();
});

afterEach(() => {
  __resetBackendPortForTests();
  delete (window as WindowWithPreload).__backendPort;
  delete (window as WindowWithPreload).electronAPI;
  vi.restoreAllMocks();
});

describe('desktop renderer whose backend port is not known yet', () => {
  it('does not resolve to the same-origin WebUI browser mode', () => {
    // The preload injects 0, which is falsy — the naive `!__backendPort` check
    // would flip a desktop renderer into same-origin routing and every request
    // would hit the Vite dev server / static host instead of aioncore.
    installDesktopPreload(0);

    expect(isWebUiBrowserMode()).toBe(false);
    expect(getBaseUrl()).toContain('127.0.0.1');
  });

  it('resolves the loopback host so a request fails fast instead of hitting the page origin', () => {
    installDesktopPreload(0);

    expect(getBackendPort()).toBeGreaterThan(0);
  });

  it('routes to the real port once the backend publishes it', () => {
    installDesktopPreload(0);

    setBackendPort(50303);

    expect(getBaseUrl()).toBe('http://127.0.0.1:50303');
  });
});

describe('a genuine WebUI browser session', () => {
  it('keeps same-origin routing when there is no preload at all', () => {
    // A real browser session has no injected port property and no electronAPI.
    expect(isWebUiBrowserMode()).toBe(true);
    expect(getBaseUrl()).toBe('');
  });
});

describe('a desktop renderer that already knows its port', () => {
  it('ignores the startup window entirely', () => {
    installDesktopPreload(4321);

    expect(isWebUiBrowserMode()).toBe(false);
    expect(getBaseUrl()).toBe('http://127.0.0.1:4321');
  });
});
