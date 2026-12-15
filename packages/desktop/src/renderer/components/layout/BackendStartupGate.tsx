/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BackendStartupFailureInfo, BackendStartupPhaseState } from '@/common/types/platform/electron';
import type { ReactNode } from 'react';
import React, { useEffect, useState } from 'react';

// Fatal reasons that render the blocking failure dialog (instead of the App).
// backend_startup_pending_slow is handled separately (benign "starting" view),
// and backend_startup_directory_unavailable intentionally stays out of this set
// to preserve existing behavior.
export function shouldShowBackendStartupFailureDialog(
  reason: BackendStartupFailureInfo['reason'] | undefined
): boolean {
  return (
    reason === 'backend_incompatible_runtime' ||
    reason === 'backend_incomplete_installation' ||
    reason === 'backend_package_architecture_mismatch' ||
    reason === 'backend_data_migration_failed' ||
    reason === 'backend_local_data_repair_failed' ||
    reason === 'backend_recoverable_database_corruption' ||
    reason === 'backend_transient_concurrent_startup' ||
    reason === 'backend_startup_exited' ||
    reason === 'backend_startup_port_report_timeout' ||
    reason === 'backend_startup_failed'
  );
}

/**
 * Resolve a phase state into the view the gate renders.
 *
 * `starting` and a benign `backend_startup_pending_slow` failure both render
 * the "still starting" view: the backend process is alive and may yet come up,
 * so neither is a broken installation.
 *
 * Exported so the control-flow decision is testable without a DOM.
 */
export function resolveBackendStartupView(state: BackendStartupPhaseState): 'starting' | 'failure' | 'app' {
  if (state.phase === 'ready') return 'app';
  if (state.phase === 'starting') return 'starting';
  return shouldShowBackendStartupFailureDialog(state.failure?.reason) ? 'failure' : 'starting';
}

/**
 * Read the backend's startup phase from the preload snapshot.
 *
 * The preload always provides it. The fallback exists for the WebUI browser
 * mode, where there is no Electron preload at all: there the backend is
 * already serving (the web host proxies to it), so the App renders directly.
 */
function readStartupPhase(): BackendStartupPhaseState {
  const bridge = window.__backendStartupBridge;
  if (bridge) return bridge.getPhase();
  const failure = window.__backendStartupFailure ?? null;
  return failure ? { phase: 'failed', failure } : { phase: 'ready' };
}

export type BackendStartupGateProps = {
  /**
   * Benign "backend is still starting" view.
   *
   * `slow` is true for `backend_startup_pending_slow` — the backend process is
   * alive but the health check timed out. That case deserves the reassuring
   * copy; the ordinary start (the backend is still warming up) shows the boot
   * skeleton instead.
   */
  renderStarting: (options: { slow: boolean }) => ReactNode;
  /** Blocking failure dialog for a fatal startup reason. */
  renderFailure: (failure: BackendStartupFailureInfo) => ReactNode;
  /** The normal application, shown once the backend is ready. */
  renderApp: () => ReactNode;
  /**
   * Rendered alongside whichever view is active.
   *
   * Used for the boot-splash hand-off, which must happen whichever way the
   * gate resolves — the starting view, the failure dialog, and the app are
   * all "the app has painted".
   */
  children?: ReactNode;
};

/**
 * Top-level gate driven by the backend startup lifecycle. It starts from the
 * one-shot preload snapshot, re-reads once on mount to resolve a READY that
 * landed before subscription, then follows backend-startup-state pushes:
 * starting → boot skeleton; ready → App; a fatal failure → the honest-failure
 * view.
 *
 * The window is created while the backend is still starting, so the initial
 * state is `starting` rather than "app": rendering the App before the backend
 * listens would fire its requests into a dead port.
 *
 * The concrete views are injected as render props so this control-flow logic
 * stays free of the heavy App/dialog import graph and remains unit-testable.
 */
const BackendStartupGate: React.FC<BackendStartupGateProps> = ({
  renderStarting,
  renderFailure,
  renderApp,
  children,
}) => {
  const [state, setState] = useState<BackendStartupPhaseState>(() => readStartupPhase());

  useEffect(() => {
    const bridge = window.__backendStartupBridge;
    if (!bridge) return;
    setState(bridge.getPhase());
    return bridge.subscribe((next) => setState(next));
  }, []);

  const view = resolveBackendStartupView(state);

  if (view === 'starting') {
    return (
      <>
        {renderStarting({ slow: state.phase === 'failed' })}
        {children}
      </>
    );
  }

  if (view === 'failure') {
    return (
      <>
        {renderFailure(state.phase === 'failed' ? state.failure : null!)}
        {children}
      </>
    );
  }

  return (
    <>
      {renderApp()}
      {children}
    </>
  );
};

export default BackendStartupGate;
