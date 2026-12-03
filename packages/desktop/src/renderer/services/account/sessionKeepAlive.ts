/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { AIPAAS_BASE_URL } from '@/renderer/api/config';
import { decodeTokenExpiry } from './tokenExpiry';

/**
 * AIPaaS 会话保活。
 *
 * ## 为什么需要它
 *
 * AIPaaS 的 JWT 有效期是 7 天（后端 `application-jwt.yml`：`jwt.expiration: 604800`），
 * 但服务端鉴权时查的不是 JWT 的 `exp`，而是内存里的 `TokenCacheContainer`
 * （`LoginInterceptor.getCertificateFromToken`）。那个缓存项的 TTL 是
 * `badou.oauth2.token.timeout`，框架默认 1 小时，只有在每个**通过鉴权的请求**结束时
 * 才会被 `LoginInterceptor.afterCompletion` 里的 `renewToken()` 续一次。
 *
 * 桌面端只在用户主动用 AIPaaS 功能时才发请求，没有定时请求。于是：
 * **闲置超过 1 小时 → 服务端回收 token → 用户下一次碰 AIPaaS 功能时被拒 →
 * 桌面端把用户踢回登录页**，哪怕 JWT 上还剩 6 天。
 *
 * 这个模块按固定间隔打一个轻量请求续上服务端的窗口，同时打印诊断日志 ——
 * 既是为了验证「1 小时滑动窗口」这个推断，也是为了在真出问题时能一眼看出
 * 「距上次成功请求过了多久」。
 */

/**
 * 保活间隔。
 *
 * 取 15 分钟：远小于服务端的 1 小时窗口，就算窗口再短一半也还留有余量；一天下来
 * 也只有 90 来次请求。
 */
export const KEEP_ALIVE_INTERVAL_MS = 15 * 60 * 1000;

/**
 * 保活请求的地址。
 *
 * 必须是**能走到 `LoginInterceptor` 的业务接口** —— 服务端只对走到拦截器的请求调
 * `renewToken`，走不到的（被 Spring Security 过滤层拦掉的 `/system/security/logon/userInfo`、
 * 免鉴权的 `/system/security/logon/findSystemInfo`）不会续期。
 *
 * 顺带的好处：这个接口在 token 失效时能分辨出来 —— enterprise flavor 返回
 * 200 + 空 body，public flavor 返回 401。
 */
export const KEEP_ALIVE_URL = `${AIPAAS_BASE_URL}/jdbc/common/basecommonlist/listJSON.do?mdCode=view_knowledge_user`;

/** 一次保活请求的结果。 */
export interface KeepAliveResult {
  /** 请求发出的时刻（毫秒时间戳）。 */
  at: number;
  /** 服务端是否认这个 token。 */
  ok: boolean;
  /** HTTP 状态码；请求根本没发出去时为 0。 */
  status: number;
  /** 响应体长度。 */
  bodyLength: number;
  /** 判定结果。 */
  reason: 'ok' | 'unauthorized' | 'empty' | 'error';
}

export interface SessionKeepAliveOptions {
  /** 取当前 token；返回 null 表示已登出，这次保活就跳过。 */
  getToken: () => string | null;
  /** 保活间隔，默认 `KEEP_ALIVE_INTERVAL_MS`。 */
  intervalMs?: number;
  /** 注入的 fetch，便于测试。 */
  fetchImpl?: typeof fetch;
  /** 注入的时钟，便于测试。 */
  now?: () => number;
}

export interface SessionKeepAlive {
  /** 停掉保活。 */
  stop: () => void;
  /** 最近一次保活的结果；一次都没跑过是 null。 */
  getLastResult: () => KeepAliveResult | null;
  /** 最近一次**成功**的保活时刻；一次都没成功过是 null。 */
  getLastSuccessAt: () => number | null;
}

/**
 * 把一次保活结果打成日志。
 *
 * 日志里带上 token 的过期时刻，这样「被踢下线」时能直接看出是 token 真的过期了
 * （`tokenExpiresInMs` 是负数），还是服务端提前把会话回收了（还剩好几天）。
 */
function logResult(result: KeepAliveResult, token: string): void {
  const expiry = decodeTokenExpiry(token);
  const payload = {
    reason: result.reason,
    status: result.status,
    bodyLength: result.bodyLength,
    tokenExpiresAt: expiry === null ? null : new Date(expiry).toISOString(),
    tokenExpiresInMs: expiry === null ? null : expiry - result.at,
  };
  if (result.ok) {
    console.info('[aipaas-keepalive] ping ok', payload);
  } else {
    console.warn('[aipaas-keepalive] ping failed', payload);
  }
}

/**
 * 启动会话保活。
 *
 * 第一次请求在 `intervalMs` 之后才发，不是启动就发。原因有二：
 *
 * - 刚登录的 token 本来就是新的，服务端的窗口刚续上，不需要立刻再续一次；
 * - 启动就发的话，渲染层的单元测试（它们只渲染 `AuthProvider`）会在测试期间
 *   真的去请求生产环境。
 *
 * 返回的句柄可以停掉保活，也可以查最近一次结果 —— 诊断「为什么被踢下线」时用得上。
 *
 * 保活失败**不会**把用户踢下线：踢下线由真正用得着 AIPaaS 的功能去触发（那里才知道
 * token 是不是真的失效了），保活只负责续期和记录。
 */
export function startSessionKeepAlive(options: SessionKeepAliveOptions): SessionKeepAlive {
  const { getToken, fetchImpl = fetch, now = Date.now } = options;
  const intervalMs = options.intervalMs ?? KEEP_ALIVE_INTERVAL_MS;

  let timer: ReturnType<typeof setInterval> | null = null;
  let lastResult: KeepAliveResult | null = null;
  let lastSuccessAt: number | null = null;

  const ping = async (): Promise<void> => {
    const token = getToken();
    if (!token) return;

    const at = now();
    let result: KeepAliveResult;
    try {
      const response = await fetchImpl(KEEP_ALIVE_URL, {
        method: 'GET',
        headers: { Token: token },
        credentials: 'include',
      });
      const text = await response.text();
      if (response.status === 401) {
        result = { at, ok: false, status: 401, bodyLength: text.length, reason: 'unauthorized' };
      } else if (!response.ok) {
        result = { at, ok: false, status: response.status, bodyLength: text.length, reason: 'error' };
      } else if (!text.trim()) {
        // enterprise flavor：token 失效时返回 200 + 空 body。
        result = { at, ok: false, status: 200, bodyLength: 0, reason: 'empty' };
      } else {
        result = { at, ok: true, status: response.status, bodyLength: text.length, reason: 'ok' };
      }
    } catch (error) {
      result = { at, ok: false, status: 0, bodyLength: 0, reason: 'error' };
      console.warn('[aipaas-keepalive] ping threw', error);
    }

    lastResult = result;
    if (result.ok) lastSuccessAt = result.at;
    logResult(result, token);
  };

  timer = setInterval(() => {
    void ping();
  }, intervalMs);

  return {
    stop: () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
    getLastResult: () => lastResult,
    getLastSuccessAt: () => lastSuccessAt,
  };
}
