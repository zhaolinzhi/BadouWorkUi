import { describe, expect, it } from 'vitest';
import type { FileTreeDelta, PreviewContentType, SaveOutcome } from './types';

describe('公共类型', () => {
  it('SaveOutcome 三种形态都可表达', () => {
    const outcomes: SaveOutcome[] = [{ kind: 'ok' }, { kind: 'conflict' }, { kind: 'failed', detail: 'EACCES' }];
    expect(outcomes.map((o) => o.kind)).toEqual(['ok', 'conflict', 'failed']);
  });

  it('内容类型覆盖桌面端已有的全部取值', () => {
    const types: PreviewContentType[] = [
      'markdown',
      'diff',
      'code',
      'html',
      'pdf',
      'ppt',
      'word',
      'excel',
      'image',
      'csv',
      'unsupported',
      'url',
      'browser',
    ];
    expect(types).toHaveLength(13);
  });

  it('保存成功可回传新的修改时间', () => {
    const outcome: SaveOutcome = { kind: 'ok', lastModified: 123 };
    expect(outcome.kind === 'ok' ? outcome.lastModified : undefined).toBe(123);
  });

  it('增量覆盖增删改三种', () => {
    const deltas: FileTreeDelta<string>[] = [
      { type: 'add', parent: 'a', node: { ref: 'a/b', name: 'b', kind: 'file' } },
      { type: 'remove', parent: 'a', ref: 'a/b' },
      { type: 'rename', parent: 'a', ref: 'a/b', name: 'c', newRef: 'a/c' },
    ];
    expect(deltas.map((d) => d.type)).toEqual(['add', 'remove', 'rename']);
  });
});
