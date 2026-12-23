/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 笔记 MCP 的**灰度开关**。
 *
 * 为什么要有开关
 * ===============
 * 笔记 MCP 服务还在开发中 —— 但「AI 帮写」不能等它。前端先把接入骨架搭好，
 * 开关关着时行为与改动前**完全一致**（不挂快照、不带工具提示），MCP 服务
 * 一就绪，拨上开关就能用。
 *
 * 三态判定
 * ========
 * 1. `localStorage['notes-ai-mcp']` —— `'on'` 开 / `'off'` 关。**显式优先**，
 *    联调时在浏览器控制台敲一下就能切，不用重新打包。**大小写不敏感**
 *    （`'ON'` / `'Off'` 与环境变量那条一致）。
 * 2. 环境变量 `VITE_NOTES_MCP` —— 打包期的默认值（`on` / `true` / `1` 算开）。
 * 3. 都没有 → **关**。
 *
 * 开关只在**建会话那一刻**被读 —— 后端只认建会话时挂的 MCP 快照，中途改开关
 * 对已有会话无效（要新建会话才生效）。
 */

/** localStorage 里的开关键。 */
export const NOTES_MCP_STORAGE_KEY = 'notes-ai-mcp';

/** 环境变量名 —— 打包期默认值。 */
const NOTES_MCP_ENV_KEY = 'VITE_NOTES_MCP';

/** 这些值算「开」。 */
const TRUTHY = new Set(['on', 'true', '1']);

/** 读 localStorage —— 隐私模式下访问它会抛错，catch 掉按「没设」处理。 */
const readStoredFlag = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(NOTES_MCP_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
};

/** 读环境变量 —— `import.meta.env` 在打包态被静态替换，dev/测试下是真实对象。 */
const readEnvFlag = (): string | null => {
  try {
    const env = import.meta.env as unknown as Record<string, string | undefined>;
    return env?.[NOTES_MCP_ENV_KEY] ?? null;
  } catch {
    return null;
  }
};

/**
 * 笔记 MCP 是否开启。
 *
 * 默认**关闭** —— MCP 服务没就绪时，帮写与改动前完全一致。
 */
export const isNotesMcpEnabled = (): boolean => {
  const stored = readStoredFlag();
  /*
   * 大小写不敏感 —— 与环境变量那条一致（`toLowerCase()`）。
   *
   * 联调时在控制台敲 `localStorage['notes-ai-mcp']='ON'` 很自然；精确匹配
   * `=== 'on'` 会让它**静默失效**（既不是 'on' 也不是 'off' → 落到环境变量
   * 判定 → 默认关），联调时极难察觉。
   */
  if (stored !== null) {
    const normalized = stored.trim().toLowerCase();
    if (normalized === 'on') return true;
    if (normalized === 'off') return false;
  }
  const fromEnv = readEnvFlag();
  return fromEnv !== null && TRUTHY.has(fromEnv.toLowerCase());
};
