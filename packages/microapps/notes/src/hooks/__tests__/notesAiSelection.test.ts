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
  buildNoteContextHint,
  buildNoteHints,
  buildNoteSelectionHint,
  collapseSelectionWhitespace,
  isSelectionSnapshotAlive,
  parseNoteSelectionHint,
} from '../notesAiSelection';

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

describe('当前笔记上下文提示', () => {
  it('没有笔记 id 时不拼提示', () => {
    expect(buildNoteContextHint(null)).toBeNull();
    expect(buildNoteContextHint({ id: '' })).toBeNull();
    expect(buildNoteContextHint({ id: '   ' })).toBeNull();
  });

  it('提示里带着笔记 id 与标题', () => {
    const hint = buildNoteContextHint({ id: 'note-1', title: '季度总结' }) ?? '';

    expect(hint).toContain('<note_context>');
    expect(hint).toContain('note-1');
    expect(hint).toContain('季度总结');
    expect(hint).toContain('</note_context>');
  });

  it('没有标题时只给 id', () => {
    const hint = buildNoteContextHint({ id: 'note-1' }) ?? '';

    expect(hint).toContain('note-1');
    expect(hint).toContain('<note_context>');
  });
});

describe('多段隐藏提示', () => {
  it('两段都拼出来 —— 上下文在前、选区在后', () => {
    const hints = buildNoteHints({ context: { id: 'note-1' }, selection: { text: '被选中的原文' } }) ?? '';

    expect(hints).toContain('<note_context>');
    expect(hints).toContain('<note_selection>');
    // 顺序固定：上下文在前，选区在后（选区段的结语要收尾）。
    expect(hints.indexOf('<note_context>')).toBeLessThan(hints.indexOf('<note_selection>'));
  });

  it('只有选区时也拼得出来', () => {
    const hints = buildNoteHints({ selection: { text: '被选中的原文' } }) ?? '';

    expect(hints).toContain('<note_selection>');
    expect(hints).not.toContain('<note_context>');
  });

  it('两段都没有时返回 null —— 调用方据此不改用户原文', () => {
    expect(buildNoteHints({})).toBeNull();
    expect(buildNoteHints({ selection: null, context: null })).toBeNull();
  });

  it('两段一起解析回来 —— 问题干净、引用原文归位', () => {
    const hints = buildNoteHints({ context: { id: 'note-1' }, selection: { text: '被选中的原文' } }) ?? '';
    const parsed = parseNoteSelectionHint(`帮我润色这段话${hints}`);

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBe('被选中的原文');
  });

  it('剥完之后界面上看不到任何内部标记（含说明文字）', () => {
    const hints = buildNoteHints({ context: { id: 'note-1', title: '季度总结' }, selection: { text: '原文' } }) ?? '';
    const parsed = parseNoteSelectionHint(`问题${hints}`);

    expect(parsed.question).not.toContain('note_context');
    expect(parsed.question).not.toContain('note_selection');
    expect(parsed.question).not.toContain('以下是用户当前正在编辑的笔记');
    expect(parsed.question).not.toContain('以下是用户在笔记中选中的内容');
    expect(parsed.question).toBe('问题');
  });

  it('旧格式消息（只有选区段）照样能剥 —— 向后兼容', () => {
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';
    const parsed = parseNoteSelectionHint(`帮我润色这段话${hint}`);

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBe('被选中的原文');
  });

  it('用户问题里恰好含整段上下文前缀时也不切错位置', () => {
    const noisy = '这样写会怎样？\n以下是用户当前正在编辑的笔记（笔记工具按 ID 定位它）：\n<note_context>\n';
    const hints = buildNoteHints({ context: { id: 'note-1' }, selection: { text: '原文' } }) ?? '';
    const parsed = parseNoteSelectionHint(`${noisy}${hints}`);

    expect(parsed.question).toBe(noisy.trim());
    expect(parsed.selection).toBe('原文');
  });
});
