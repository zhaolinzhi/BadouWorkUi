/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Web 模式（浏览器直连 aioncore）的账号认证。
 *
 * 桌面端用 AIPaSS 的外部登录：主进程用 shell 打开系统浏览器，登录成功后
 * 通过 `badouwork://auth/callback` 深链把 token 送回渲染层。那条链路依赖
 * Electron，浏览器里根本没有对应的 IPC 通道——登录按钮调用的
 * `ipcBridge.auth.startExternalLogin` 在浏览器里永远不会 settle，页面就
 * 卡在「正在打开登录页」。
 *
 * aioncore 自带一套本地账号认证，浏览器里可以直接用：
 *
 *   POST /login                          { username, password, remember } → 设置会话 cookie
 *   POST /logout                         → 清掉会话 cookie
 *   GET  /api/auth/status                → { is_authenticated, needs_setup }
 *   GET  /api/auth/internal/users/system → 当前登录用户
 *
 * WebUI 模式（web-host 的静态服务器）把 `/login`、`/logout` 和 `/api/*`
 * 反向代理到后端，所以浏览器里同源就能完成整套登录。
 */

import { getBaseUrl } from '@/common/adapter/httpBridge';

/**
 * 是否运行在没有 Electron 原生层的环境里（普通浏览器 / WebUI）。
 *
 * 判据是 `window.electronAPI` 在不在：桌面端的 preload 一定会注入它
 * （packages/desktop/src/preload/main.ts），浏览器里则没有。外部登录要靠
 * Electron 打开系统浏览器、再接住 `badouwork://` 深链回调，所以「有没有
 * 这个原生层」正好就是「能不能走桌面那条登录链路」。
 *
 * 不用 httpBridge 的 `isWebUiBrowserMode()`：它回答的是「API 该打到哪个
 * 源」，在 jsdom 里也会返回 true——而测试环境模拟的是桌面端，用它会让
 * 一堆既有用例误判成 web 模式。
 */
export const isWebAuthMode = (): boolean =>
  typeof window !== 'undefined' && typeof document !== 'undefined' && !('electronAPI' in window);

export type WebAuthUser = {
  id: string;
  username: string;
};

export type WebAuthStatus = {
  /** 会话 cookie 是否有效。 */
  isAuthenticated: boolean;
  /** 后端还没有设置密码——首次使用需要先初始化。 */
  needsSetup: boolean;
};

/**
 * 登录失败的原因，与 `login.errors.*` 的 i18n key 一一对应。
 */
export type WebLoginFailure = 'invalidCredentials' | 'tooManyAttempts' | 'serverError' | 'networkError';

export type WebLoginResult =
  | { success: true; token: string; user: WebAuthUser }
  | { success: false; reason: WebLoginFailure };

type AuthStatusResponse = {
  success?: boolean;
  is_authenticated?: boolean;
  needs_setup?: boolean;
  data?: { is_authenticated?: boolean; needs_setup?: boolean };
};

type SystemUserResponse = {
  data?: { id?: string; username?: string } | null;
};

type LoginResponse = {
  success?: boolean;
  token?: string;
  user?: { id?: string; username?: string };
};

/** 查询后端登录态。浏览器里没有预注入的 token，会话只存在于 cookie 里。 */
export async function fetchWebAuthStatus(): Promise<WebAuthStatus> {
  const response = await fetch(`${getBaseUrl()}/api/auth/status`, { credentials: 'include' });
  if (!response.ok) {
    throw new Error(`Auth status request failed (${response.status})`);
  }
  const json = (await response.json()) as AuthStatusResponse;
  return {
    isAuthenticated: json.is_authenticated ?? json.data?.is_authenticated ?? false,
    needsSetup: json.needs_setup ?? json.data?.needs_setup ?? false,
  };
}

/** 取当前登录用户；未登录或后端返回异常时返回 null。 */
export async function fetchWebAuthUser(): Promise<WebAuthUser | null> {
  const response = await fetch(`${getBaseUrl()}/api/auth/internal/users/system`, { credentials: 'include' });
  if (!response.ok) return null;
  const json = (await response.json()) as SystemUserResponse;
  const id = json.data?.id;
  const username = json.data?.username;
  if (!id || !username) return null;
  return { id, username };
}

/**
 * 用用户名密码登录。成功时后端在响应里下发会话 cookie，浏览器随后的请求
 * 会自动带上它。
 */
export async function loginWithPassword(
  username: string,
  password: string,
  remember: boolean
): Promise<WebLoginResult> {
  let response: Response;
  try {
    response = await fetch(`${getBaseUrl()}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ username, password, remember }),
    });
  } catch {
    return { success: false, reason: 'networkError' };
  }

  if (response.status === 429) return { success: false, reason: 'tooManyAttempts' };
  if (response.status === 401) return { success: false, reason: 'invalidCredentials' };
  if (!response.ok) return { success: false, reason: 'serverError' };

  const json = (await response.json().catch(() => ({}))) as LoginResponse;
  const id = json.user?.id;
  const userName = json.user?.username;
  if (!json.success || !json.token || !id || !userName) {
    return { success: false, reason: 'serverError' };
  }
  return { success: true, token: json.token, user: { id, username: userName } };
}

/** 登出：让后端把会话 cookie 作废。失败不抛错——拿不到就说明会话已失效。 */
export async function logoutWebSession(): Promise<void> {
  try {
    await fetch(`${getBaseUrl()}/logout`, { method: 'POST', credentials: 'include' });
  } catch {
    /* 本地清理照旧继续 */
  }
}
