/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Web-mode login page: the local-account form is replaced by an AIPaaS
 * email/password form (Task 8).
 *
 * Assertions use the i18n keys themselves as visible text: the `react-i18next`
 * mock below returns the key, and the `login.aipaas.*` keys are not in the
 * locale bundles yet (Task 10 adds them), so key strings are the expected
 * labels for now.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const startExternalLogin = vi.fn(async () => ({ success: true }));
const loginWithAipaaS = vi.fn(async () => ({ success: true as const, token: 'jwt-token' }));
const fetchAipaaSUser = vi.fn(async () => ({ id: 'u-1', username: '赵钱' }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'zh-CN' },
  }),
}));

// Rendering the real Arco components is too heavy for this page; thin
// stand-ins keep the wiring assertions without pulling in the whole library.
// They must forward `aria-label` so `getByLabelText` finds the fields.
vi.mock('@arco-design/web-react', () => {
  const Input = ({
    value,
    onChange,
    placeholder,
    id,
    'aria-label': ariaLabel,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    placeholder?: string;
    id?: string;
    'aria-label'?: string;
  }) => (
    <input
      id={id}
      aria-label={ariaLabel}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange?.(event.target.value)}
    />
  );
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
  };
});

vi.mock('@icon-park/react', () => ({
  Lock: () => null,
  User: () => null,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    auth: { startExternalLogin: { invoke: startExternalLogin } },
  },
}));

vi.mock('@/renderer/services/i18n', () => ({
  changeLanguage: vi.fn(),
}));

vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ status: 'unauthenticated', refresh: vi.fn() }),
}));

vi.mock('@/renderer/services/account/webAuth', () => ({
  isWebAuthMode: () => true,
}));

vi.mock('@/renderer/services/account/aipaasWebAuth', () => ({
  loginWithAipaaS,
  fetchAipaaSUser,
}));

const LoginPage = (await import('@/renderer/pages/login/index')).default;

describe('登录页 —— 网页端 AIPaaS 登录', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('渲染 AIPaaS 账号密码表单', async () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    expect(await screen.findByLabelText('login.aipaas.email')).toBeTruthy();
    expect(await screen.findByLabelText('login.aipaas.password')).toBeTruthy();
  });

  it('登录成功后写入 external_auth 并刷新页面', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    await user.type(await screen.findByLabelText('login.aipaas.email'), 'zhao@example.com');
    await user.type(await screen.findByLabelText('login.aipaas.password'), 's3cret');
    await user.click(screen.getByRole('button', { name: 'login.aipaas.submit' }));

    await waitFor(() => {
      expect(loginWithAipaaS).toHaveBeenCalledWith('zhao@example.com', 's3cret');
    });
    await waitFor(() => {
      const stored = window.localStorage.getItem('external_auth');
      expect(stored).toBeTruthy();
      expect(JSON.parse(stored ?? '{}')).toMatchObject({ token: 'jwt-token', userId: 'u-1', username: '赵钱' });
    });
  });

  it('登录失败时不写 external_auth', async () => {
    loginWithAipaaS.mockResolvedValueOnce({ success: false, reason: 'invalidCredentials' });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    await user.type(await screen.findByLabelText('login.aipaas.email'), 'zhao@example.com');
    await user.type(await screen.findByLabelText('login.aipaas.password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'login.aipaas.submit' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('login.errors.invalidCredentials');
    });
    expect(window.localStorage.getItem('external_auth')).toBeNull();
  });
});
