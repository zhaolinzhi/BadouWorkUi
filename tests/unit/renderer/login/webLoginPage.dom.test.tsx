/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '@/renderer/pages/login';

const { loginWithPasswordMock, refreshMock, fetchWebAuthStatusMock } = vi.hoisted(() => ({
  loginWithPasswordMock: vi.fn(),
  refreshMock: vi.fn(),
  fetchWebAuthStatusMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'zh-CN' },
  }),
}));

// 直接渲染真实的 Arco 组件太重；用薄替身断言交互接线。
vi.mock('@arco-design/web-react', () => {
  const Input = ({
    value,
    onChange,
    placeholder,
    id,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    placeholder?: string;
    id?: string;
  }) => <input id={id} value={value} placeholder={placeholder} onChange={(event) => onChange?.(event.target.value)} />;
  return {
    Input: Object.assign(Input, {
      Password: Input,
    }),
    Button: ({
      loading,
      disabled,
      onClick,
      children,
    }: {
      loading?: boolean;
      disabled?: boolean;
      onClick?: () => void;
      children?: React.ReactNode;
    }) => (
      <button type='button' disabled={disabled} data-loading={String(loading)} onClick={onClick}>
        {children}
      </button>
    ),
    Checkbox: ({
      checked,
      onChange,
      children,
    }: {
      checked?: boolean;
      onChange?: (checked: boolean) => void;
      children?: React.ReactNode;
    }) => (
      <label>
        <input type='checkbox' checked={checked} onChange={(event) => onChange?.(event.target.checked)} />
        {children}
      </label>
    ),
  };
});

vi.mock('@icon-park/react', () => ({
  Lock: () => null,
  User: () => null,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    auth: { startExternalLogin: { invoke: vi.fn() } },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  changeLanguage: vi.fn(),
}));

vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ status: 'unauthenticated', refresh: refreshMock }),
}));

vi.mock('@/renderer/services/account/webAuth', () => ({
  isWebAuthMode: () => true,
  fetchWebAuthStatus: fetchWebAuthStatusMock,
  loginWithPassword: loginWithPasswordMock,
}));

const navigateMock = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

describe('LoginPage (web mode)', () => {
  beforeEach(() => {
    loginWithPasswordMock.mockReset();
    refreshMock.mockReset().mockResolvedValue(undefined);
    fetchWebAuthStatusMock.mockReset().mockResolvedValue({ isAuthenticated: false, needsSetup: false });
    navigateMock.mockReset();
  });

  it('renders the username/password form instead of the external SSO button', () => {
    render(<LoginPage />);
    expect(screen.getByLabelText('login.username')).toBeTruthy();
    expect(screen.getByLabelText('login.password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'login.webSubmit' })).toBeTruthy();
    expect(screen.queryByText('login.submit')).toBeNull();
  });

  it('shows the setup hint when the backend has no admin password yet', async () => {
    fetchWebAuthStatusMock.mockResolvedValue({ isAuthenticated: false, needsSetup: true });
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByText('login.webSetupHint')).toBeTruthy());
  });

  it('refuses an empty submit without calling the backend', async () => {
    render(<LoginPage />);
    await act(async () => {
      screen.getByRole('button', { name: 'login.webSubmit' }).click();
    });
    expect(loginWithPasswordMock).not.toHaveBeenCalled();
    expect(screen.getByText('login.errors.empty')).toBeTruthy();
  });

  it('surfaces invalid credentials without refreshing the session', async () => {
    loginWithPasswordMock.mockResolvedValue({ success: false, reason: 'invalidCredentials' });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('login.username'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('login.password'), { target: { value: 'wrong' } });
    await act(async () => {
      screen.getByRole('button', { name: 'login.webSubmit' }).click();
    });
    expect(loginWithPasswordMock).toHaveBeenCalledWith('admin', 'wrong', false);
    expect(await screen.findByText('login.errors.invalidCredentials')).toBeTruthy();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it('refreshes the auth session after a successful login', async () => {
    loginWithPasswordMock.mockResolvedValue({ success: true, token: 'jwt', user: { id: 'u1', username: 'admin' } });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('login.username'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('login.password'), { target: { value: 'pw' } });
    await act(async () => {
      screen.getByRole('button', { name: 'login.webSubmit' }).click();
    });
    expect(await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1))).toBeTruthy();
  });
});
