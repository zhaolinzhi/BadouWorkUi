/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Web 模式（浏览器 / WebUI）的环境判定。
 *
 * 桌面端的登录走 AIPaaS 外部登录：主进程用 shell 打开系统浏览器，登录成功后
 * 通过 `badouwork://auth/callback` 深链把 token 送回渲染层。那条链路依赖
 * Electron。浏览器里没有原生层，深链无法回调——网页端改由登录页直接调
 * AIPaaS 的登录接口（`aipaasWebAuth.ts`），登录态写进 localStorage 的
 * `external_auth`，与桌面端同一格式。
 */

/**
 * Whether the app runs without the Electron native layer (plain browser /
 * WebUI).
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
