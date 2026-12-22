/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 「AI 帮写」的引用提示契约 —— build 与 parse 必须对得上。
 *
 * 这份提示是**给模型看的**：发问时它被追加到用户消息正文末尾，界面上不能露出。
 * 后端持久化的是发出去的完整原文，所以刷新恢复历史时必须能把它**剥回来** ——
 * 剥出来的原文正好让历史轮次也能显示「引用了哪一段」。
 */
import { describe, expect, it } from 'vitest';

import {
  buildNoteSelectionHint,
  collapseSelectionWhitespace,
  isSelectionSnapshotAlive,
  parseNoteSelectionHint,
} from '../notesAiSelection';
import {
  buildNoteSelectionHint as buildNoteSelectionHintFromContract,
  buildNoteHintTail,
} from '../notesMcp/notesMcpHint';

describe('引用提示', () => {
  it('没有选区时不拼提示', () => {
    expect(buildNoteSelectionHint(null)).toBeNull();
    expect(buildNoteSelectionHint({ text: '   ' })).toBeNull();
  });

  it('拼出的提示里带着选区原文', () => {
    const hint = buildNoteSelectionHint({ text: '被选中的原文' });
    expect(hint).toContain('<note_selection>');
    expect(hint).toContain('被选中的原文');
    expect(hint).toContain('</note_selection>');
  });

  it('解析回来：问题与引用原文各自归位', () => {
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';
    const parsed = parseNoteSelectionHint(`帮我润色这段话${hint}`);

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBe('被选中的原文');
  });

  it('没有提示的普通消息原样返回', () => {
    const parsed = parseNoteSelectionHint('帮我润色这段话');

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBeNull();
  });

  it('多行选区也能原样解析回来', () => {
    const selection = '第一行\n第二行\n第三行';
    const hint = buildNoteSelectionHint({ text: selection }) ?? '';
    const parsed = parseNoteSelectionHint(`问题${hint}`);

    expect(parsed.selection).toBe(selection);
  });

  it('提示段被剥掉后，界面看不到内部标记', () => {
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';
    const parsed = parseNoteSelectionHint(`问题${hint}`);

    expect(parsed.question).not.toContain('<note_selection>');
    expect(parsed.question).not.toContain('note_selection');
  });

  it('用户问题里恰好含整段前缀时也不切错位置', () => {
    // 用户自己在问题里写了整段前缀（连 `<note_selection>` 标记一起）。
    const noisy = '这样写会怎样？\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\n';
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';
    const parsed = parseNoteSelectionHint(`${noisy}${hint}`);

    // 提示总是追加在末尾 —— 前缀要从**最后**一处开始剥。
    expect(parsed.question).toBe(noisy.trim());
    expect(parsed.selection).toBe('被选中的原文');
  });
});

describe('选区文本的空白压缩', () => {
  it('压掉行尾空白', () => {
    expect(collapseSelectionWhitespace('第一行   \n第二行')).toBe('第一行\n第二行');
  });

  it('连续空行最多留一个空行', () => {
    expect(collapseSelectionWhitespace('第一行\n\n\n\n\n第二行')).toBe('第一行\n\n第二行');
  });

  it('连续空格压成一个', () => {
    expect(collapseSelectionWhitespace('指标    目标')).toBe('指标 目标');
  });

  it('全是空白时压成空串 —— 调用方据此不显示引用框', () => {
    expect(collapseSelectionWhitespace('\n\n \t \n')).toBe('');
  });

  it('普通文本原样保留', () => {
    expect(collapseSelectionWhitespace('让资料沉淀与内容创作形成闭环')).toBe('让资料沉淀与内容创作形成闭环');
  });
});

describe('选区提示（委托多段提示契约）', () => {
  it('转出来的 build 与新契约一致 —— 格式只有一处定义', () => {
    expect(buildNoteSelectionHint({ text: 'X' })).toBe(buildNoteSelectionHintFromContract({ text: 'X' }));
  });

  it('parse 把上下文段与工具段也剥掉 —— 界面不露内部标记', () => {
    const suffix =
      buildNoteHintTail({
        selection: { text: '被选中的原文' },
        context: { id: 'n-1' },
        tools: { toolNames: ['query_note'] },
      }) ?? '';
    const parsed = parseNoteSelectionHint(`问题${suffix}`);

    expect(parsed.question).toBe('问题');
    expect(parsed.selection).toBe('被选中的原文');
  });
});
