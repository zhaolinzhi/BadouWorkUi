/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { AIPAAS_BASE_URL } from '@/renderer/api/config';

/**
 * AIPaaS 会话探活。
 *
 * 应用启动时问一次服务端「这个 token 还认吗」，让失效的会话直接落在登录页，
 * 而不是先进应用、再被第一个业务请求的 401 连提示带强制登出地顶回来。
 *
 * ## 为什么这里没有「保活」
 *
 * 这个模块曾经还有一套 15 分钟一次的保活 ping。当时服务端把 token 放在内存缓存
 * （`TokenCacheContainer`）里，TTL 1 小时，只有每个通过鉴权的请求会续期——闲置
 * 超过 1 小时的会话会被提前回收，客户端只能靠定时请求续命。
 *
 * 2026-12-23 服务端更新后的实测推翻了这个前提：
 *
 * - JWT 有效期 7 天，`exp` 精确等于签发时刻 + 604800 秒（public 与 enterprise
 *   两个部署一致；此前客户端注释里写 7 天、实测 1 小时，是那次更新之前的事）；
 * - 一个**闲置 3 小时 45 分钟、期间零请求**的 token，服务端照样接受。
 *
 * 也就是说服务端现在直接校验 JWT，不再依赖那块会过期的缓存，客户端没有
 * 什么可续的——保活只会每天白白发 90 来个请求。它被移除了。哪天服务端又
 * 改回「缓存 + 滑动续期」，把保活加回来之前先重新实测一遍，别照着注释恢复。
 */

/**
 * 探活请求的地址。
 *
 * 必须是**能走到服务端鉴权层的业务接口**。`/system/security/logon/userInfo`
 * 不行：它在 enterprise flavor 上被 Spring Security 过滤层拦掉，对**有效**
 * token 也返回 401（2026-12-23 实测），拿来探活会把有效会话误判成失效。
 *
 * 注意：**空 body 证明不了 token 失效**。实测同一个接口在 enterprise flavor 上
 * 对有效 token 也返回 200 + 空 body（那边查不到数据），public flavor 对失效 token
 * 返回 401。只有明确的 401 才算数。
 */
export const SESSION_PROBE_URL = `${AIPAAS_BASE_URL}/jdbc/common/basecommonlist/listJSON.do?mdCode=view_knowledge_user`;

/**
 * 一次会话探活的结果。
 *
 * - `valid` —— 服务端认这个 token。
 * - `expired` —— 服务端**明确拒了**（401/403）。只有这一种才算"过期"。
 * - `unknown` —— 问不出结论（网络不通、超时、其它状态码）。
 */
export type SessionProbeVerdict = 'valid' | 'expired' | 'unknown';

export interface SessionProbeOptions {
  /** 注入的 fetch，便于测试。 */
  fetchImpl?: typeof fetch;
  /** 请求超时（毫秒）。超时按 `unknown` 处理。 */
  timeoutMs?: number;
}

/**
 * 探活请求的超时。
 *
 * 探活挡在应用启动前面，不能让它把启动卡住：8 秒还没回来就当"问不出来"。
 */
export const SESSION_PROBE_TIMEOUT_MS = 8_000;

/**
 * 问服务端：这个 token 还认吗。
 *
 * ## 为什么不能只看"响应体是不是空的"
 *
 * 列表类接口在两种完全不同的情况下都会返回空 body：
 *
 * - enterprise flavor 对**失效**的 token 返回 200 + 空 body；
 * - 但同一个接口在**有效**时也可能返回 200 + 空 body（查不到数据）。
 *
 * 这两件事在响应上长得一模一样，所以空 body 证明不了任何事。
 * 只有服务端**明确拒绝**（401/403）才算"会话没了"。
 *
 * ## 为什么要探活
 *
 * localStorage 里有 token 只说明"曾经登录过"。服务端对 token 有自己的判断权
 * （JWT 有效期、服务端会话状态），客户端猜不了。以前应用启动时直接假设
 * "有 token 就是已登录"，于是第一个业务请求撞上 401 才炸。
 */
export async function probeSession(token: string, options: SessionProbeOptions = {}): Promise<SessionProbeVerdict> {
  if (!token) return 'unknown';
  const { fetchImpl = fetch, timeoutMs = SESSION_PROBE_TIMEOUT_MS } = options;

  try {
    const response = await fetchImpl(SESSION_PROBE_URL, {
      method: 'GET',
      headers: { Token: token },
      credentials: 'include',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 401 || response.status === 403) return 'expired';
    if (response.ok) return 'valid';
    return 'unknown';
  } catch (error) {
    console.warn('[aipaas-probe] session probe failed:', error);
    return 'unknown';
  }
}
