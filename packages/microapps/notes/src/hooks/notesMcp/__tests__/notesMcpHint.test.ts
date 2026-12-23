/**
 * 多段隐藏提示的 build/parse 契约。
 *
 * 提示是**给模型看的**：发问时附在用户消息正文末尾，界面上不能露出。后端持久化
 * 是发出去的完整原文，刷新恢复历史时必须能把它剥干净。
 *
 * 三段提示：选区（`note_selection`）、当前笔记信息（`note_context`）、
 * 工具用法引导（`note_mcp`）。每段可缺省。
 */
import { describe, expect, it } from 'vitest';

import {
  buildNoteContextHint,
  buildNoteHintTail,
  buildNoteSelectionHint,
  buildNoteToolsHint,
  parseNoteHints,
  type NoteContextSource,
  type NoteHintParts,
} from '../notesMcpHint';

describe('隐藏提示 —— 组装', () => {
  it('没有选区时不拼选区段', () => {
    expect(buildNoteSelectionHint(null)).toBeNull();
    expect(buildNoteSelectionHint({ text: '   ' })).toBeNull();
  });

  it('选区段带着原文与标签', () => {
    const hint = buildNoteSelectionHint({ text: '被选中的原文' }) ?? '';

    expect(hint).toContain('<note_selection>');
    expect(hint).toContain('被选中的原文');
    expect(hint).toContain('</note_selection>');
  });

  it('选区段的格式与改动前完全一致 —— 线上已有会话要能解析', () => {
    // 这一段逐字锁死：线上历史消息里的选区段就是这个样子。
    expect(buildNoteSelectionHint({ text: 'X' })).toBe(
      '\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\nX\n</note_selection>\n请基于这段选中的内容完成任务；用户的问题与选区无关时，以用户的问题为准。'
    );
  });

  it('笔记信息为空时不拼上下文段', () => {
    expect(buildNoteContextHint(null)).toBeNull();
    expect(buildNoteContextHint({ id: '' })).toBeNull();
  });

  it('上下文段带着 id / title / 笔记本名', () => {
    const hint = buildNoteContextHint({ id: 'n-1', title: '季度总结', notebookName: '工作' }) ?? '';

    expect(hint).toContain('<note_context>');
    expect(hint).toContain('n-1');
    expect(hint).toContain('季度总结');
    expect(hint).toContain('工作');
    expect(hint).toContain('</note_context>');
  });

  it('上下文段不带笔记全文 —— 全文靠 MCP 工具查', () => {
    /*
     * `NoteContextSource` 里**没有** content 字段（类型上就装不下正文）——
     * 这里用断言绕开类型检查，验证的是：**就算**运行时多带了正文，
     * 拼出来的提示里也不该出现它。
     */
    const context = { id: 'n-1', title: 'T', content: '不该出现的正文' } as NoteContextSource;
    const hint = buildNoteContextHint(context) ?? '';

    expect(hint).not.toContain('不该出现的正文');
  });

  it('工具名清单为空时不拼工具段', () => {
    expect(buildNoteToolsHint({ toolNames: [] })).toBeNull();
    expect(buildNoteToolsHint({ toolNames: ['  '] })).toBeNull();
  });

  it('工具段指名 notes-server 与工具名', () => {
    const hint = buildNoteToolsHint({ toolNames: ['query_note', 'update_note'] }) ?? '';

    expect(hint).toContain('notes-server');
    expect(hint).toContain('query_note');
    expect(hint).toContain('update_note');
    expect(hint).toContain('</note_mcp>');
  });

  it('尾部提示把三段按固定顺序拼起来', () => {
    const parts: NoteHintParts = {
      selection: { text: '选中的原文' },
      context: { id: 'n-1', title: '标题' },
      tools: { toolNames: ['query_note'] },
    };
    const suffix = buildNoteHintTail(parts) ?? '';

    // 顺序固定：选区 → 上下文 → 工具引导。
    expect(suffix.indexOf('<note_selection>')).toBeLessThan(suffix.indexOf('<note_context>'));
    expect(suffix.indexOf('<note_context>')).toBeLessThan(suffix.indexOf('<note_mcp>'));
  });

  it('没有可拼的段时返回 null —— 调用方据此不改用户原文', () => {
    expect(buildNoteHintTail({})).toBeNull();
    expect(buildNoteHintTail({ selection: null })).toBeNull();
  });
});

describe('隐藏提示 —— 解析', () => {
  it('三段齐全时各自归位', () => {
    const suffix =
      buildNoteHintTail({
        selection: { text: '被选中的原文' },
        context: { id: 'n-1', title: '季度总结' },
        tools: { toolNames: ['query_note'] },
      }) ?? '';
    const parsed = parseNoteHints(`帮我润色这段话${suffix}`);

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBe('被选中的原文');
    expect(parsed.context).toContain('n-1');
    expect(parsed.tools).toContain('query_note');
  });

  it('只有选区段时也能解析（线上已有会话的旧格式）', () => {
    const suffix = buildNoteHintTail({ selection: { text: '被选中的原文' } }) ?? '';
    const parsed = parseNoteHints(`帮我润色这段话${suffix}`);

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBe('被选中的原文');
    expect(parsed.context).toBeNull();
    expect(parsed.tools).toBeNull();
  });

  it('各段缺省时不影响其余段', () => {
    const suffix = buildNoteHintTail({ context: { id: 'n-1' } }) ?? '';
    const parsed = parseNoteHints(`问题${suffix}`);

    expect(parsed.question).toBe('问题');
    expect(parsed.selection).toBeNull();
    expect(parsed.context).toContain('n-1');
  });

  it('没有提示的普通消息原样返回', () => {
    const parsed = parseNoteHints('帮我润色这段话');

    expect(parsed.question).toBe('帮我润色这段话');
    expect(parsed.selection).toBeNull();
  });

  it('多行选区也能原样解析回来', () => {
    const selection = '第一行\n第二行\n第三行';
    const suffix = buildNoteHintTail({ selection: { text: selection } }) ?? '';
    const parsed = parseNoteHints(`问题${suffix}`);

    expect(parsed.selection).toBe(selection);
  });

  it('剥完之后界面看不到任何内部标记', () => {
    const suffix =
      buildNoteHintTail({
        selection: { text: '被选中的原文' },
        context: { id: 'n-1' },
        tools: { toolNames: ['query_note'] },
      }) ?? '';
    const parsed = parseNoteHints(`问题${suffix}`);

    expect(parsed.question).not.toContain('<note_selection>');
    expect(parsed.question).not.toContain('<note_context>');
    expect(parsed.question).not.toContain('<note_mcp>');
    expect(parsed.question).not.toContain('note_selection');
  });

  it('剥完之后问题里不留任何一段的说明文字', () => {
    const suffix =
      buildNoteHintTail({
        selection: { text: '被选中的原文' },
        context: { id: 'n-1' },
        tools: { toolNames: ['query_note'] },
      }) ?? '';
    const parsed = parseNoteHints(`问题${suffix}`);

    // 定界符里的说明文字（「以下是用户在笔记中选中的内容…」等）也必须剥掉 ——
    // 只剥标签会把这半句留在用户气泡里。
    expect(parsed.question).not.toContain('以下是用户在笔记中选中的内容');
    expect(parsed.question).not.toContain('以下是用户当前正在编辑的笔记信息');
    expect(parsed.question).toBe('问题');
  });

  it('用户问题里恰好含整段前缀时也不切错位置', () => {
    // 用户自己在问题里写了整段前缀（连说明文字与标签一起）。
    const noisy = '这样写会怎样？\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\n';
    const suffix = buildNoteHintTail({ selection: { text: '被选中的原文' } }) ?? '';
    const parsed = parseNoteHints(`${noisy}${suffix}`);

    // 提示总是追加在末尾 —— 前缀要从**最后**一处开始剥。
    expect(parsed.question).toBe(noisy.trim());
    expect(parsed.selection).toBe('被选中的原文');
  });

  it('用户问题里含标签名时不被误剥', () => {
    const noisy = '我的笔记里有 <note_context> 这个标签';
    const suffix = buildNoteHintTail({ context: { id: 'n-1' } }) ?? '';
    const parsed = parseNoteHints(`${noisy}${suffix}`);

    expect(parsed.question).toBe(noisy.trim());
    expect(parsed.context).toContain('n-1');
  });
});
