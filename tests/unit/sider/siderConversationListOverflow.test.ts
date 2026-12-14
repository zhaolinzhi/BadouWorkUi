/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 侧栏对话列表不能出现横向滚动。
 *
 * 背景:本项目没有全局 `box-sizing: border-box` —— UnoCSS 的 preflight 只设了
 * `border-width/style/color`,Arco 也只给自己的组件设 border-box,其余元素一律
 * 是浏览器默认的 content-box。
 *
 * 会话行 `.chat-history__item` 是 `width: 100%` + 左右 padding,在 content-box 下
 * 每行都比滚动容器宽出 26px(项目内的行 `data-dim-icon` 再多 24px padding-left)。
 * 而滚动容器只写了 `overflow-y: auto`:按 CSS 规范,`overflow-x: visible` 在同一
 * 元素的另一个轴不是 visible 时会**计算成 `auto`**,于是列表多出横向滚动能力 ——
 * 底部冒出横向滚动条,内容还能被横向拖走,左侧的分区标题(「项目」「对话」)被推出
 * 可视区,只剩最后一个字露在边缘。
 *
 * 修法是让行的 padding 落在 `width: 100%` 之内,再给滚动容器兜底禁止横向滚动。
 * 这里锁住这两条前提,免得以后有人改样式时又把它们删掉。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const RENDERER_STYLES = path.resolve(__dirname, '../../../packages/desktop/src/renderer/styles');
const SIDER_STYLES = path.resolve(__dirname, '../../../packages/desktop/src/renderer/components/layout/Sider');

/** 去掉注释 —— 注释里也会出现 `overflow:` 之类的字样,留着会误判。 */
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 取某个选择器对应的声明块(选择器必须独占一行、以 `{` 结尾)。 */
const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`样式表里找不到规则: ${selector}`);
  return match[1];
};

/** 声明块里某个属性的值。 */
const decl = (body: string, property: string): string | undefined => {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(body.trim());
  return match?.[1].trim();
};

const layoutCss = stripComments(fs.readFileSync(path.join(RENDERER_STYLES, 'layout.css'), 'utf8'));
const siderCss = stripComments(fs.readFileSync(path.join(SIDER_STYLES, 'Sider.module.css'), 'utf8'));

describe('侧栏对话列表的横向滚动', () => {
  it('会话行用 border-box,让左右 padding 落在 width:100% 之内', () => {
    const body = ruleBody(layoutCss, '.chat-history__item');
    expect(decl(body, 'box-sizing')).toBe('border-box');
    // 前提:行确实带左右 padding 且是 width:100%,只有 border-box 才能兜住。
    expect(decl(body, 'width')).toBe('100%');
    expect(decl(body, 'padding-left')).toBeTruthy();
    expect(decl(body, 'padding-right')).toBeTruthy();
  });

  it('项目内的会话行(data-dim-icon)同样不溢出', () => {
    // data-dim-icon 变体把 padding-left 加到 34px,content-box 下溢出更多,
    // 所以它必须继承同一套 box-sizing(不单独声明即继承)。
    const body = ruleBody(layoutCss, ".chat-history__item[data-dim-icon='true']");
    expect(decl(body, 'box-sizing')).toBeUndefined();
    expect(decl(body, 'padding-left')).toBe('34px');
  });

  it('滚动容器显式禁止横向滚动,溢出也不会冒出横向滚动条', () => {
    const body = ruleBody(siderCss, '.scrollArea');
    expect(decl(body, 'overflow-x')).toBe('hidden');
  });

  it('项目没有全局 border-box —— 这正是会话行必须自己声明的原因', () => {
    // 这条断言锁的是「为什么不能靠全局 reset 兜底」:如果哪天全局补上了
    // box-sizing: border-box,会话行的 border-box 就成了冗余但无害的声明,
    // 测试需要提醒人同步清理,而不是默默留下两条互不知情的规则。
    const preflight = fs.readFileSync(path.resolve(__dirname, '../../../uno.config.ts'), 'utf8');
    expect(preflight).not.toMatch(/box-sizing\s*:\s*border-box/);
  });
});
