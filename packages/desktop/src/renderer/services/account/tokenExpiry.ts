/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * AIPaaS 的 JWT 过期时间。
 *
 * 后端 `application-jwt.yml` 里 `jwt.expiration: 604800`（7 天），JWT payload 的
 * `exp` 就是签发时间 + 7 天。桌面端以前从不读这个值 —— 过期的 token 会被一直当成
 * 有效会话，用户进到界面里用着用着才被服务端拒绝、突然踢回登录页。这里把 payload
 * 解出来，让调用方能在发请求之前就知道 token 还能用多久。
 */

/** JWT payload 里我们关心的字段。其余字段（authorities、LOGON_BDUSER 等）用不到。 */
export interface TokenClaims {
  /** 过期时间，秒级 Unix 时间戳（JWT 标准）。 */
  exp?: number;
  /** 登录名。JWT 里是加密过的，这里只用来给日志一个人类可读的身份。 */
  user_name?: string;
}

/**
 * 解一段 base64url。
 *
 * JWT 用的是 base64url（`-` `_` 代替 `+` `/`，且不带 padding），要还原成标准
 * base64 才能交给 `atob`。payload 里可能有中文，所以按 UTF-8 解回字符串。
 */
function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * 解出 JWT 的 claims。
 *
 * @param token JWT 字符串。
 * @returns claims；token 不是合法 JWT 或 payload 不是 JSON 对象时返回 null。
 */
export function decodeTokenClaims(token: string): TokenClaims | null {
  const segments = token.split('.');
  if (segments.length !== 3) return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(segments[1])) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as TokenClaims;
  } catch {
    return null;
  }
}

/**
 * 解出 JWT 的过期时刻。
 *
 * @param token JWT 字符串。
 * @returns 毫秒级时间戳；没有可用的 `exp` 时返回 null。
 */
export function decodeTokenExpiry(token: string): number | null {
  const exp = decodeTokenClaims(token)?.exp;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  return exp * 1000;
}
