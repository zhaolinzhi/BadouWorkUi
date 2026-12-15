/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The window is now created while the backend is still starting, so the
 * renderer has to be able to tell "the backend is not up yet" apart from
 * "the backend failed".
 *
 * The old contract conflated the two: `getState()` returned
 * `BackendStartupFailureInfo | null`, and `null` meant "no failure" — which
 * the gate read as "ready, render the App". With an early window that is
 * wrong: `null` also covers "the backend has not started yet", and the App
 * would immediately fire requests against a backend that is not listening.
 *
 * These tests pin the phase contract the boot skeleton depends on.
 */

import { act, cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import BackendStartupGate from '@/renderer/components/layout/BackendStartupGate';
import type { BackendStartupPhaseState } from '@/common/types/platform/electron';

type Bridge = NonNullable<Window['__backendStartupBridge']>;

function installBridge(initial: BackendStartupPhaseState): {
  push: (next: BackendStartupPhaseState) => void;
} {
  let listener: ((state: BackendStartupPhaseState) => void) | undefined;
  const bridge: Bridge = {
    getPhase: () => initial,
    getState: () => (initial.phase === 'failed' ? initial.failure : null),
    subscribe: (callback) => {
      listener = callback;
      return () => {
        listener = undefined;
      };
    },
  };
  window.__backendStartupBridge = bridge;
  return {
    push: (next) => {
      // act() so React processes the state update before the assertions run.
      act(() => {
        listener?.(next);
      });
    },
  };
}

const gateProps = {
  renderStarting: () => <div data-testid='view-starting' />,
  renderFailure: (failure: { reason: string }) => <div data-testid='view-failure'>{failure.reason}</div>,
  renderApp: () => <div data-testid='view-app' />,
};

afterEach(() => {
  cleanup();
  delete window.__backendStartupBridge;
});

describe('BackendStartupGate — the backend is still starting', () => {
  it('shows the starting view instead of the App while the backend has not reported ready', () => {
    // The window exists, the backend does not. Rendering the App here would
    // fire its requests into a port nobody is listening on yet.
    installBridge({ phase: 'starting' });

    render(<BackendStartupGate {...gateProps} />);

    expect(screen.getByTestId('view-starting')).toBeTruthy();
    expect(screen.queryByTestId('view-app')).toBeNull();
  });

  it('switches to the App as soon as the backend reports ready', () => {
    const { push } = installBridge({ phase: 'starting' });

    render(<BackendStartupGate {...gateProps} />);
    expect(screen.getByTestId('view-starting')).toBeTruthy();

    push({ phase: 'ready' });

    expect(screen.getByTestId('view-app')).toBeTruthy();
    expect(screen.queryByTestId('view-starting')).toBeNull();
  });

  it('shows the failure view when the backend fails during startup', () => {
    installBridge({ phase: 'failed', failure: { reason: 'backend_startup_exited' } });

    render(<BackendStartupGate {...gateProps} />);

    expect(screen.getByTestId('view-failure').textContent).toBe('backend_startup_exited');
    expect(screen.queryByTestId('view-app')).toBeNull();
    expect(screen.queryByTestId('view-starting')).toBeNull();
  });

  it('keeps the pending-slow failure on the starting view rather than the failure dialog', () => {
    // A health timeout that kept the process alive is benign — the backend may
    // still come up, so it must not be shown as a broken installation.
    installBridge({ phase: 'failed', failure: { reason: 'backend_startup_pending_slow' } });

    render(<BackendStartupGate {...gateProps} />);

    expect(screen.getByTestId('view-starting')).toBeTruthy();
    expect(screen.queryByTestId('view-failure')).toBeNull();
    expect(screen.queryByTestId('view-app')).toBeNull();
  });
});
