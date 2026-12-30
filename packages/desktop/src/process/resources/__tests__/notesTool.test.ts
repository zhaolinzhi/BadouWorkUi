/**
 * @vitest-environment node
 *
 * 笔记 MCP 的 `note_update` 工具 —— 参数组装与 schema 契约。
 *
 * 为什么这个工具要单独测：
 *
 * 1. **部分更新的语义** —— 后端 `PUT /api/notes/{id}` 是部分更新，但只有
 *    「模型没传的字段**完全不出现在请求体里**」才安全。`title: undefined`
 *    一旦被序列化过去，后端会读成「清空标题」。
 * 2. **正文是整体替换** —— 工具描述必须把这件事说死，否则模型会只发新写的
 *    那一段、把其余正文悄悄丢掉。描述是模型能读到的唯一说明。
 *
 * 放在 `process/resources/__tests__/` 而不是 `builtinMcp/__tests__/`：
 * `builtinMcp/` 已有 11 个直接子项（超过仓库 ≤10 的约定），再加一个目录
 * 只会让既有违规更糟。
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NOTE_UPDATE_DESCRIPTION, NOTE_UPDATE_SCHEMA, buildNoteUpdateParams } from '../builtinMcp/notesTool';

describe('buildNoteUpdateParams', () => {
  it('只把模型传了的字段放进请求体', () => {
    const result = buildNoteUpdateParams({ content: '新正文' });

    expect(result).toEqual({ params: { content: '新正文' }, changedFields: ['content'] });
    // 关键：title / tags 不能以 undefined 的形式出现在 body 里
    expect(Object.keys(result?.params ?? {})).toEqual(['content']);
  });

  it('改了哪些字段就说哪些 —— 模型据此知道什么落库了', () => {
    const result = buildNoteUpdateParams({ title: '新标题', tags: ['a', 'b'] });

    expect(result?.changedFields).toEqual(['title', 'tags']);
    expect(result?.params).toEqual({ title: '新标题', tags: ['a', 'b'] });
  });

  it('一个字段都没传时返回 null —— 不发无意义的 PUT', () => {
    expect(buildNoteUpdateParams({})).toBeNull();
    expect(buildNoteUpdateParams({ title: undefined, content: undefined, tags: undefined })).toBeNull();
  });

  it('空正文是合法的（清空笔记），不能被当成「没传」', () => {
    const result = buildNoteUpdateParams({ content: '' });

    expect(result).not.toBeNull();
    expect(result?.changedFields).toEqual(['content']);
    expect(result?.params.content).toBe('');
  });

  it('空标签列表也是合法的（清空标签）', () => {
    const result = buildNoteUpdateParams({ tags: [] });

    expect(result?.changedFields).toEqual(['tags']);
    expect(result?.params.tags).toEqual([]);
  });
});

describe('NOTE_UPDATE_SCHEMA', () => {
  const parse = (input: unknown) => z.object(NOTE_UPDATE_SCHEMA).parse(input);

  it('note_id 必填', () => {
    expect(() => parse({})).toThrow();
    expect(() => parse({ note_id: '' })).toThrow();
  });

  it('标题不能是空串 —— 那等于没有标题', () => {
    expect(() => parse({ note_id: 'n1', title: '' })).toThrow();
  });

  it('正文可以是空串', () => {
    expect(parse({ note_id: 'n1', content: '' }).content).toBe('');
  });
});

describe('NOTE_UPDATE_DESCRIPTION', () => {
  it('说清正文是整体替换，不是补丁', () => {
    // 这段描述是模型能读到的唯一说明 —— 少了「整体替换」，模型就会只发
    // 新写的那一段，把其余正文丢掉。
    expect(NOTE_UPDATE_DESCRIPTION).toContain('WHOLESALE');
    expect(NOTE_UPDATE_DESCRIPTION).toContain('note_get');
  });

  it('提醒它覆盖的是用户当前的内容', () => {
    expect(NOTE_UPDATE_DESCRIPTION).toContain('replaces their edit too');
  });

  it('把「改分类」指到 note_move，避免两个工具职责重叠', () => {
    expect(NOTE_UPDATE_DESCRIPTION).toContain('note_move');
  });
});
