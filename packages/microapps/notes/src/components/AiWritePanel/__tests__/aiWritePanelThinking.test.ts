/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」面板里思考折叠面板的样式 —— 回归锁。
 *
 * 症状一：思考内容**展开/收不起来** —— 点标题没反应。
 *
 * 症状二：标题只是一行灰字，**看不出能点**（没有展开/收起的图标标识）。
 *
 * 这里的折叠面板是**自己渲染**的（没用共享层的 `AiThinkingBlock` —— 它只给
 * 一行文字，没有可折叠的视觉线索）。行为用共享层导出的 `useThinkingPanel`
 * （展开/折叠 + 计时只有这一份实现），外观归这里。
 *
 * 锁住的不变量：
 * 1. 折叠态把正文收起来（`max-height: 0` + 裁掉溢出）；
 * 2. 展开态给回正文区高度；
 * 3. 标题条是整行可点的（不换行、超长省略）；
 * 4. **有折叠箭头**，且展开时旋转（▸ → ▾）—— 缺了箭头用户就不知道能点。
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const CSS_PATH = path.resolve(__dirname, '../AiWriteTurn.module.css');
/** 去掉注释 —— 注释里也会出现 `max-height` 之类的字样，留着会误判。 */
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

describe('思考折叠面板的样式', () => {
  it('折叠态把正文收起来（高度 0 + 裁掉溢出）', () => {
    const body = ruleBody('.thinkingBody');
    expect(decl(body, 'max-height')).toBe('0');
    expect(decl(body, 'overflow')).toBe('hidden');
  });

  it('展开态给回正文区高度', () => {
    const body = ruleBody(".thinkingBody[data-expanded='true']");
    expect(decl(body, 'max-height')).not.toBe('0');
    expect(decl(body, 'overflow')).toBe('auto');
  });

  it('标题条是整行可点的（不换行、超长省略）', () => {
    const header = ruleBody('.thinkingHeader');
    expect(decl(header, 'display')).toBe('flex');
    expect(decl(header, 'width')).toBe('100%');
    expect(decl(header, 'cursor')).toBe('pointer');

    const summary = ruleBody('.thinkingSummary');
    expect(decl(summary, 'text-overflow')).toBe('ellipsis');
    expect(decl(summary, 'white-space')).toBe('nowrap');
  });

  it('有折叠箭头，展开时旋转', () => {
    // 折叠态朝右（▸），展开态转 90° 朝下（▾）。
    expect(ruleBody('.thinkingCaret')).toBeTruthy();
    expect(decl(ruleBody('.thinkingCaretExpanded'), 'transform')).toBe('rotate(90deg)');
  });
});
