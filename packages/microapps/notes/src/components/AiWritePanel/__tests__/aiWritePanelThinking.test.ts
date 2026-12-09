/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」面板里思考折叠面板的样式 —— 回归锁。
 *
 * 症状：思考内容**展开/收不起来** —— 点标题没反应。
 *
 * 成因：共享层的 `AiThinkingBlock` 只给语义 class（`ai-thinking-header` /
 * `ai-thinking-body`），**折叠的显隐由调用方的样式实现**。少了这几条规则，
 * 组件虽然切了 `data-expanded`，正文却既没有 `max-height: 0` 收起、也没有
 * 展开态的高度 —— 一直全开着。
 *
 * （问知识库页与主应用会话消息流各有一份自己的，这里对齐它们的写法。）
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
    const body = ruleBody('.bubble :global(.ai-thinking-body)');
    expect(decl(body, 'max-height')).toBe('0');
    expect(decl(body, 'overflow')).toBe('hidden');
  });

  it('展开态给回正文区高度', () => {
    const body = ruleBody(".bubble :global(.ai-thinking-body[data-expanded='true'])");
    expect(decl(body, 'max-height')).not.toBe('0');
    expect(decl(body, 'overflow')).toBe('auto');
  });

  it('标题条是整行可点的（不换行、超长省略）', () => {
    const header = ruleBody('.bubble :global(.ai-thinking-header)');
    expect(decl(header, 'display')).toBe('flex');
    expect(decl(header, 'width')).toBe('100%');

    const summary = ruleBody('.bubble :global(.ai-thinking-summary)');
    expect(decl(summary, 'text-overflow')).toBe('ellipsis');
    expect(decl(summary, 'white-space')).toBe('nowrap');
  });
});
