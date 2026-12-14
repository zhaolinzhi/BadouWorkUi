/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AIPaaS 登录客户端（网页端登录用）。
 *
 * 桌面端的外部登录走 `badouwork://auth/callback` 深链：AIPaaS 前端把 token
 * 通过自定义协议交回主进程。浏览器里没有协议处理器，深链拿不到 token ——
 * AIPaaS 的回调 scheme 又是白名单（aionui / badouwork / badouworkenterprise），
 * 不支持 http 回调。所以网页端只能自己调登录接口。
 *
 * 契约（AIPaaS 前端 `aipaas-public` 的实际实现）：
 *   POST {AIPAAS_BASE_URL}/system/security/logon/logon?data=<base64>
 *     data = Base64(AES-128-CBC(JSON{email, password}))
 *     key = iv = "izMNRXR9Cx96fTiE"（与 AIPaaS 前端一致）
 *     → { result: boolean, tip: number, message: string }
 *       成功时 message 就是 JWT。
 *   POST {AIPAAS_BASE_URL}/system/security/logon/userInfo   （Token 头）
 *     → { id, name, ... }
 *
 * 用 crypto-js 而不是 WebCrypto：`crypto.subtle` 只在安全上下文可用，
 * 而 WebUI 允许通过局域网 IP 以 http 访问 —— 那时 crypto.subtle 不存在。
 */

import CryptoJS from 'crypto-js';
import { AIPAAS_BASE_URL } from '@/renderer/api/config';

/** 与 AIPaaS 前端一致的 AES key / iv。 */
const AIPASS_CIPHER_KEY = 'izMNRXR9Cx96fTiE';

const LOGON_PATH = '/system/security/logon/logon';
const USER_INFO_PATH = '/system/security/logon/userInfo';

export type AipaaSLoginFailure = 'invalidCredentials' | 'networkError' | 'serverError';

export type AipaaSLoginResult = { success: true; token: string } | { success: false; reason: AipaaSLoginFailure };

export type AipaaSUser = {
  id: string;
  username: string;
};

/**
 * Encrypt login credentials for the AIPaaS logon endpoint.
 *
 * AIPaaS 的 logon 接口只接受一个 `data` 参数,内容是整个凭据对象的
 * AES-128-CBC 密文（Base64）。
 */
export function encryptCredentials(payload: { email: string; password: string }): string {
  const key = CryptoJS.enc.Utf8.parse(AIPASS_CIPHER_KEY);
  const cipher = CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(JSON.stringify(payload)), key, {
    iv: key,
    mode: CryptoJS.mode.CBC,
  });
  return CryptoJS.enc.Base64.stringify(cipher.ciphertext);
}

/**
 * Log in with an AIPaaS account (email + password).
 *
 * 失败一律转成 `reason`，不抛异常 —— 登录页要把它映射成用户看得懂的提示。
 */
export async function loginWithAipaaS(email: string, password: string): Promise<AipaaSLoginResult> {
  let response: Response;
  try {
    response = await fetch(
      `${AIPAAS_BASE_URL}${LOGON_PATH}?data=${encodeURIComponent(encryptCredentials({ email, password }))}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      }
    );
  } catch (error) {
    console.warn('[aipaas-web-auth] logon request failed:', error);
    return { success: false, reason: 'networkError' };
  }

  if (!response.ok) {
    return { success: false, reason: 'serverError' };
  }

  let body: { result?: boolean; message?: string };
  try {
    body = (await response.json()) as { result?: boolean; message?: string };
  } catch (error) {
    console.warn('[aipaas-web-auth] unexpected logon response:', error);
    return { success: false, reason: 'serverError' };
  }

  if (body.result !== true || !body.message) {
    return { success: false, reason: 'invalidCredentials' };
  }
  return { success: true, token: body.message };
}

/**
 * Fetch the current AIPaaS user with a token.
 *
 * 拿不到就返回 null —— 登录页据此把"登录成功但取不到用户"当作失败处理。
 */
export async function fetchAipaaSUser(token: string): Promise<AipaaSUser | null> {
  try {
    const response = await fetch(`${AIPAAS_BASE_URL}${USER_INFO_PATH}`, {
      method: 'POST',
      credentials: 'include',
      headers: { Token: token, Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { id?: string; name?: string };
    if (!body.id) return null;
    return { id: body.id, username: body.name ?? body.id };
  } catch (error) {
    console.warn('[aipaas-web-auth] user info request failed:', error);
    return null;
  }
}
