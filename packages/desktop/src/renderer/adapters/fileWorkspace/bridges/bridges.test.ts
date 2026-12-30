/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 桥的两条纪律各一条用例：
 * 1. `labelsFallback` 的键集合与包的 `FileWorkspaceLabels` **完全一致** —— 包加
 *    一个词条，这条就红（桌面侧副本会漂移，这是唯一的守卫）。
 * 2. `AION_THEME_VARS` 覆盖全部 15 个 `--fw-*`，且每个值都是 `var(--…)` 引用
 *    （写死色值 = 把默认主题抄进桌面，11 个内置 preset 全失效）。
 */

import { describe, expect, it } from 'vitest';

import type { FileWorkspaceLabels, FileWorkspaceTheme } from '@badouwork/file-workspace';

import { zhCNLabels } from '@badouwork/file-workspace';

import { createAionLabels } from './aionLabels';
import { fallbackLabels } from './labelsFallback';
import { AION_THEME_VAR_KEYS, AION_THEME_VARS } from './themeVars';

describe('bridges/labelsFallback', () => {
  it('键集合与包的 FileWorkspaceLabels 完全一致（包加词条 → 这里红）', () => {
    expect(Object.keys(fallbackLabels).toSorted()).toEqual(Object.keys(zhCNLabels).toSorted());
  });

  it('值也逐条一致 —— 副本漂移（抄错一个中文）会被抓到', () => {
    expect(fallbackLabels).toEqual(zhCNLabels);
  });

  it('createAionLabels 返回完整对象（不是 Partial）', () => {
    // t() 原样回显 key，模拟「桌面词条齐全」的情况。
    const labels = createAionLabels(((key: string) => `t:${key}`) as never);

    expect(Object.keys(labels).toSorted()).toEqual(Object.keys(fallbackLabels).toSorted());
    for (const [key, value] of Object.entries(labels)) {
      expect(value, `${key} 不能是 undefined`).toBeTruthy();
      expect(typeof value).toBe('string');
    }
    // 类型守卫：返回值必须是完整的 FileWorkspaceLabels。
    const check: FileWorkspaceLabels = labels;
    expect(check.searchPlaceholder).toBeTruthy();
  });

  it('桌面缺词条时用 defaultValue 兜底（不是把 key 回显给用户）', () => {
    // 桌面那几条不存在的 key（`preview.oversized.*` 等）走的是包默认值；
    // 这里测的是「t() 拿不到词条时退回 defaultValue」这条路径。
    const t = ((key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? `__MISSING__:${key}`) as never;

    const labels = createAionLabels(t);

    // 桌面有对应词条的那些，t() 拿不到时应退回包的中文，而不是 key 本身。
    expect(labels.searchPlaceholder).toBe(fallbackLabels.searchPlaceholder);
    expect(labels.refresh).toBe(fallbackLabels.refresh);
    // 桌面无对应词条的，本来就该是包默认值（与 t() 无关）。
    expect(labels.refreshHasUpdate).toBe(fallbackLabels.refreshHasUpdate);
    expect(labels.connectionLost).toBe(fallbackLabels.connectionLost);
    expect(labels.saveConflict).toBe(fallbackLabels.saveConflict);
    // `{{count}}` 占位符必须原样保留（包在渲染时 replace）。
    expect(labels.searchLimitReached).toContain('{{count}}');
  });
});

describe('bridges/themeVars', () => {
  it('覆盖全部 15 个 --fw-* 变量（漏一个就是一处静默的颜色偏差）', () => {
    expect(Object.keys(AION_THEME_VARS).toSorted()).toEqual([...AION_THEME_VAR_KEYS].toSorted());
    expect(AION_THEME_VAR_KEYS).toHaveLength(15);
  });

  it('每个值都是桌面主题变量的 var() 引用，不是写死的色值', () => {
    for (const [key, value] of Object.entries(AION_THEME_VARS)) {
      const isVarRef = /^var\(--[a-z0-9-]+\)$/.test(value);
      // 几何 / 字号桌面没有对应变量，允许是字面量 —— 但必须是桌面量纲里的值。
      const isLiteral = value === '4px' || value === '12px';
      expect(isVarRef || isLiteral, `${key} = ${value}`).toBe(true);
    }
  });

  it('背景 / 文字 / 边框 / 强调色 / 状态色各取桌面的对应档位', () => {
    expect(AION_THEME_VARS['--fw-bg-1']).toBe('var(--bg-1)');
    expect(AION_THEME_VARS['--fw-bg-2']).toBe('var(--color-fill-2)');
    expect(AION_THEME_VARS['--fw-bg-3']).toBe('var(--color-fill-3)');
    expect(AION_THEME_VARS['--fw-text-primary']).toBe('var(--color-text-1)');
    expect(AION_THEME_VARS['--fw-text-secondary']).toBe('var(--color-text-2)');
    expect(AION_THEME_VARS['--fw-text-tertiary']).toBe('var(--bg-6)');
    expect(AION_THEME_VARS['--fw-border']).toBe('var(--border-base)');
    expect(AION_THEME_VARS['--fw-accent']).toBe('var(--primary)');
    expect(AION_THEME_VARS['--fw-accent-hover']).toBe('var(--primary-5)');
    expect(AION_THEME_VARS['--fw-accent-soft']).toBe('var(--primary-1)');
    expect(AION_THEME_VARS['--fw-accent-contrast']).toBe('var(--text-white)');
    expect(AION_THEME_VARS['--fw-danger']).toBe('var(--danger)');
    expect(AION_THEME_VARS['--fw-warning']).toBe('var(--warning)');
  });

  it('形状是包的 FileWorkspaceTheme（Record<string, string>）', () => {
    const theme: FileWorkspaceTheme = AION_THEME_VARS;
    expect(theme['--fw-radius']).toBe('4px');
  });
});
