/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 包的 `--fw-*`（15 个）→ 桌面主题变量的映射表，**深浅两套**。
 *
 * **产出形状**：`FileWorkspaceTheme`（`Record<string, string>`），值是
 * `var(--xxx)` 字符串。包把它写成行内 style 挂在根元素上
 * （`themeToStyle`），于是变量解析发生在**运行时**、按当前主题求值 —— 主题切换
 * 不需要重建映射表，也不需要重新渲染。
 *
 * 这与「在桌面样式表里写 `[data-theme='dark'] { --fw-bg-1: ... }`」的常规做法
 * 不同。选行内 `var()` 的理由：
 * - **主题变量可以在 `<html>` 上也可以在 `body` 上**：桌面自己的 token 在
 *   `<html>`（`[data-color-scheme='default'][data-theme='dark']`），但 Arco 的
 *   `--color-*` 在 `body`（`body[arco-theme='dark']`，`applyTheme.ts:62`）。
 *   `var()` 会沿 DOM 向上找，挂在树根上两处都够得着；写死一份 CSS 就得挑一个
 *   挂点，挑错就拿到浅色值。
 * - 桌面换主题（11 个内置 preset 各自覆盖 `--bg-*` / `--color-*`）时，这张表
 *   **不用跟着改** —— 它只写「`--fw-bg-1` 就是 `--bg-1`」这层关系，不写值。
 *
 * **为什么给的是 `var()` 而不是色值**：写死色值就等于把默认主题的值抄进包，
 * 11 个内置 preset 全部失效（用户换成 Horizon 紫，树还是蓝的）。
 */

import type { FileWorkspaceTheme } from '@badouwork/file-workspace';

/**
 * 15 个 `--fw-*` → 桌面主题变量的映射。
 *
 * 逐条对照 `styles/themes/default-color-scheme.css`（浅色 `:root` + 深色
 * `[data-color-scheme='default'][data-theme='dark']`）。**深浅两列的值不同源时
 * 如实记录**，不为了「对齐包」去改桌面主题 —— 桌面是什么就映射什么。
 *
 * | 包变量 | 桌面变量 | 浅色 | 深色 | 备注 |
 * | --- | --- | --- | --- | --- |
 * | `--fw-bg-1` | `--bg-1` | `#f9fafb` | `#1a1a1a` | 与包同值 |
 * | `--fw-bg-2` | `--color-fill-2` | `#f2f3f5` | 半透明白 0.08 | ⚠️ 与包**不同源** |
 * | `--fw-bg-3` | `--color-fill-3` | `#e5e6eb` | 半透明白 0.12 | ⚠️ 与包**不同源** |
 * | `--fw-text-primary` | `--color-text-1` | `#000000` | `#ffffff` | 与包同值 |
 * | `--fw-text-secondary` | `--color-text-2` | `#4e5969` | 半透明白 0.7 | ⚠️ 与包**不同源** |
 * | `--fw-text-tertiary` | `--bg-6` | `#86909c` | `#5a5a5a` | ⚠️ 深色值与包不同 |
 * | `--fw-border` | `--border-base` | `#e5e6eb` | `#333333` | 与包同值 |
 * | `--fw-accent` | `--primary` | `#165dff` | `#4d9fff` | ⚠️ 深色值与包不同 |
 * | `--fw-accent-hover` | `--primary-5` | `#4080ff` | `#306fff` | ⚠️ 深色值与包不同 |
 * | `--fw-accent-soft` | `--primary-1` | `#e8f3ff` | `#000d4d` | ⚠️ 深色值与包不同 |
 * | `--fw-accent-contrast` | `--text-white` | `#ffffff` | `#ffffff` | 桌面没有专门的 token |
 * | `--fw-danger` | `--danger` | `#f53f3f` | `#f76560` | 与包同值 |
 * | `--fw-warning` | `--warning` | `#ff7d00` | `#ff9a2e` | ⚠️ 深色值与包不同 |
 * | `--fw-radius` | `--border-radius-medium` | `4px` | `4px` | Arco 的 4px |
 * | `--fw-font-size` | （无对应） | `12px` | `12px` | 桌面的树没有字号变量 |
 *
 * ⚠️ **三处「不同源」的实测差异**（映射按**桌面的实际值**，不按包的）：
 * 1. `--fw-bg-2/3` 与 `--fw-text-secondary` 取 Arco 的 `--color-fill-*` /
 *    `--color-text-2`，而**这三个变量挂在 `body` 上、不在 `:root`**（Arco 的
 *    `arco.css`）。深色下它们是**半透明白**（`rgba(255,255,255,0.08/0.12/0.7)`），
 *    包给的是实色 `#262626` / `#333333` / `#ced3da`。半透明在树根那层背景上会
 *    透出底色 —— 视觉上与桌面其他 Arco 组件一致（那也用的是同一组变量），但与
 *    包的深色默认值不同。**这是「与桌面对齐」的取舍**：桌面今天所有 Arco 皮肤
 *    都走这组变量，树跟着走才不会出现「一个深色、一个浅灰」。
 * 2. `--fw-text-tertiary` 取 `--bg-6`（桌面浅色 `#86909c` 与包同值，深色
 *    `#5a5a5a` 比包的 `#86909c` 暗）。桌面的次弱文字就是这个，跟着桌面。
 * 3. `--fw-accent` / `--fw-warning` 取 `--primary` / `--warning`，深色下分别是
 *    `#4d9fff` / `#ff9a2e`（包给 `#4080ff` / `#ffb21a`）。桌面的深色主色是
 *    `#4d9fff`，与 Arco 深色预设的 `--arcoblue-5: #306fff` 也不同源 —— 桌面
 *    自己就分了两套（`--primary` 与 Arco 的 `--primary-5`），这张表如实映射，
 *    不合并。
 *
 * **四个桌面没有一一对应变量的**：
 * - `--fw-accent-contrast`（强调色底上的文字色）→ `--text-white`。桌面没有
 *   「on-accent」这个 token，但选中态文字（`--notes-brand` 等）用的就是白。
 * - `--fw-accent-hover` → `--primary-5`（Arco 的主色悬停档）。桌面自己的
 *   `--primary` 只有一档，hover 态借 Arco 的色阶。
 * - `--fw-accent-soft`（强调色淡底，选中态背景）→ `--primary-1`（Arco 的
 *   最浅档）。浅色下 `#e8f3ff` 与包的默认值恰好同值。
 * - `--fw-font-size` → **保留 `12px`**。桌面没有树字号变量（`--code-font-size`
 *   是代码字号，语义不同；`--chat-font-size` 是聊天字号，会随用户在设置里调，
 *   树不该跟着变）。写死 12px 与包的默认值一致。
 */
export const AION_THEME_VARS: FileWorkspaceTheme = {
  // 背景三层
  '--fw-bg-1': 'var(--bg-1)',
  '--fw-bg-2': 'var(--color-fill-2)',
  '--fw-bg-3': 'var(--color-fill-3)',
  // 文字三档
  '--fw-text-primary': 'var(--color-text-1)',
  '--fw-text-secondary': 'var(--color-text-2)',
  '--fw-text-tertiary': 'var(--bg-6)',
  // 边框
  '--fw-border': 'var(--border-base)',
  // 强调色四态
  '--fw-accent': 'var(--primary)',
  '--fw-accent-hover': 'var(--primary-5)',
  '--fw-accent-soft': 'var(--primary-1)',
  '--fw-accent-contrast': 'var(--text-white)',
  // 状态色
  '--fw-danger': 'var(--danger)',
  '--fw-warning': 'var(--warning)',
  // 几何 / 字号（桌面没有对应变量，取与包默认值相同的值）
  '--fw-radius': '4px',
  '--fw-font-size': '12px',
};

/**
 * 15 个变量**全部覆盖**的守卫表 —— 给测试用，也在需要时做运行时自检。
 *
 * 包的 `tokens.css` 定义了 15 个 `--fw-*`，漏一个就是一个「这一处颜色跟着包的
 * 默认值、不跟桌面主题」的静默偏差（浅色下可能看不出来，深色下才炸）。
 */
export const AION_THEME_VAR_KEYS = [
  '--fw-bg-1',
  '--fw-bg-2',
  '--fw-bg-3',
  '--fw-text-primary',
  '--fw-text-secondary',
  '--fw-text-tertiary',
  '--fw-border',
  '--fw-accent',
  '--fw-accent-hover',
  '--fw-accent-soft',
  '--fw-accent-contrast',
  '--fw-danger',
  '--fw-warning',
  '--fw-radius',
  '--fw-font-size',
] as const satisfies readonly (keyof FileWorkspaceTheme)[];
