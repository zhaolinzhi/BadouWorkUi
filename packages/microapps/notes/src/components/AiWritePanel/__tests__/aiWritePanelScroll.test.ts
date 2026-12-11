/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」面板消息列表的滚动容器 —— 回归锁。
 *
 * 症状：AI 的回答回来了，列表**不自动滚到最新内容**（用户得自己拖）。
 *
 * 成因在样式表：共享层 `AiMessageList` 的结构是「外层 wrapper（`className`
 * 落在这里）+ 内层 scroller」，而自动滚动的 hook（`useAutoScroll`）盯的是
 * **内层**那个元素。把 `overflow` 加在外层的话，真正滚动的是外层，内层的
 * `scrollHeight` 恒等于 `clientHeight` —— hook 量到的「离底部距离」永远是 0，
 * `scrollToBottom` 什么也滚不动。
 *
 * 所以这里锁三条不变量（与问知识库页同一套写法）：
 * 1. 外层自己不滚（`overflow: hidden`）；
 * 2. 内层（`.scroll > div`）才是滚动容器（`overflow: auto`）；
 * 3. 外层是 flex 列容器、内层 `flex: 1` —— 否则内层拿不到高度，
 *    内容一多就顶破面板而不是在面板里滚动。
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const CSS_PATH = path.resolve(__dirname, '../index.module.css');
/** 去掉注释 —— 注释里也会出现 `overflow:` 之类的字样，留着会误判。 */
const css = fs.readFileSync(CSS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 取某个选择器对应的声明块。 */
const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`样式表里找不到规则: ${selector}`);
  return match[1];
};

/** 声明块里某个属性的值。 */
const decl = (body: string, property: string): string | undefined => {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`).exec(body.trim());
  return match?.[1].trim();
};

describe('AI 帮写面板的滚动容器', () => {
  it('外层不自己滚 —— 滚动归内层，hook 驱动的正是内层', () => {
    const body = ruleBody('.scroll');
    expect(decl(body, 'overflow')).toBe('hidden');
  });

  it('内层是滚动容器', () => {
    const body = ruleBody('.scroll > div');
    expect(decl(body, 'overflow')).toBe('auto');
  });

  it('外层是 flex 列容器、内层 flex:1 —— 内层才有确定的高度', () => {
    const outer = ruleBody('.scroll');
    expect(decl(outer, 'display')).toBe('flex');
    expect(decl(outer, 'flex-direction')).toBe('column');
    expect(decl(outer, 'min-height')).toBe('0');

    const inner = ruleBody('.scroll > div');
    expect(decl(inner, 'flex')).toBe('1');
    expect(decl(inner, 'min-height')).toBe('0');
  });
});
