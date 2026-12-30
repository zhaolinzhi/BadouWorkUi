/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createStubResponse } from '../../../stubs/response';

const messageWarningMock = vi.fn();

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { ...actual.Message, warning: messageWarningMock },
  };
});

vi.mock('@/renderer/api', () => ({
  AIPAAS_BASE_URL: 'http://example.test',
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const { AuthProvider, useAuth } = await import('@/renderer/hooks/context/AuthContext');

const Probe: React.FC<{ onReady: (api: ReturnType<typeof useAuth>) => void }> = ({ onReady }) => {
  const api = useAuth();
  React.useEffect(() => {
    onReady(api);
  }, [api, api.ready, api.status, api.user, onReady]);
  return <span data-testid='probe-status'>{api.status}</span>;
};

beforeEach(() => {
  messageWarningMock.mockReset();
  localStorage.clear();
  // fetch is invoked inside logout() to ping the AIPAAS logout endpoint. Mock it so the
  // logout promise resolves synchronously under fake timers; otherwise the setStatus call
  // inside logout never runs and our post-1s assertion sees status === 'authenticated'.
  //
  // The stub is a *complete* Response: the session-keep-alive path reads the
  // body and headers, and a bare `{ ok: true }` makes those throw inside a
  // catch block — noise that reads like a real backend failure.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(createStubResponse()))
  );
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AuthContext.notifyTokenExpired', () => {
  it('signs the user out without a toast', async () => {
    // Simulate a logged-in session so the post-logout transition is observable.
    localStorage.setItem('external_auth', JSON.stringify({ token: 'tok', userId: 'u1', username: 'u1' }));

    let captured: ReturnType<typeof useAuth> | undefined;
    await act(async () => {
      render(
        <AuthProvider>
          <Probe
            onReady={(api) => {
              captured = api;
            }}
          />
        </AuthProvider>
      );
    });

    expect(captured).toBeDefined();
    if (!captured) throw new Error('probe did not capture api');
    expect(captured.status).toBe('authenticated');

    act(() => {
      captured!.notifyTokenExpired('task-center');
    });

    // No toast: the login page the user lands on already says the session is
    // over. The toast used to be the thing the user complained about.
    expect(messageWarningMock).not.toHaveBeenCalled();

    // The sign-out is immediate — there is no toast to read anymore.
    await act(async () => {
      await Promise.resolve();
    });

    expect(captured.status).toBe('unauthenticated');
  });

  it('fires only once per session even when invoked twice', async () => {
    localStorage.setItem('external_auth', JSON.stringify({ token: 'tok', userId: 'u1', username: 'u1' }));

    let captured: ReturnType<typeof useAuth> | undefined;
    await act(async () => {
      render(
        <AuthProvider>
          <Probe
            onReady={(api) => {
              captured = api;
            }}
          />
        </AuthProvider>
      );
    });

    if (!captured) throw new Error('probe did not capture api');
    expect(captured.status).toBe('authenticated');

    act(() => {
      captured!.notifyTokenExpired('task-center');
      captured!.notifyTokenExpired('kb-chat');
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(captured.status).toBe('unauthenticated');
    // One sign-out: one AIPaaS logout request, not one per duplicate report.
    const logoutCalls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(
      (call) => (call as unknown as [string])[0] === 'http://example.test/system/security/logout/logout'
    );
    expect(logoutCalls).toHaveLength(1);
  });

  it('resets the guard on successful login', async () => {
    localStorage.setItem('external_auth', JSON.stringify({ token: 'tok', userId: 'u1', username: 'u1' }));

    let captured: ReturnType<typeof useAuth> | undefined;
    await act(async () => {
      render(
        <AuthProvider>
          <Probe
            onReady={(api) => {
              captured = api;
            }}
          />
        </AuthProvider>
      );
    });

    if (!captured) throw new Error('probe did not capture api');
    expect(captured.status).toBe('authenticated');

    act(() => {
      captured!.notifyTokenExpired('task-center');
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(captured.status).toBe('unauthenticated');

    act(() => {
      captured!.completeExternalLogin('new-tok', { id: 'u2', username: 'u2' });
    });

    // The new session is live again, so a fresh expiry report has to be acted
    // on: the guard is per session, not per app lifetime.
    await act(async () => {
      await Promise.resolve();
    });
    expect(captured.status).toBe('authenticated');

    act(() => {
      captured!.notifyTokenExpired('task-center');
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(captured.status).toBe('unauthenticated');
  });
});
