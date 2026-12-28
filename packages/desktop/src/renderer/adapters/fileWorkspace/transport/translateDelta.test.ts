/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

import type { DirRef } from '../../../pages/conversation/explorer/explorerModel';
import { translateDelta } from './translateDelta';

const target: DirRef = { pe_id: 'peA', relative_path: 'src' };

describe('translateDelta', () => {
  it('added → 包的 add（ref 由父路径 + 新名算出）', () => {
    const out = translateDelta(target, [{ op: 'added', name: 'x.ts', kind: 'file' }]);
    expect(out).toEqual([
      {
        type: 'add',
        parent: 'peA\0src',
        node: { ref: 'peA\0src/x.ts', name: 'x.ts', kind: 'file', childrenLoaded: true },
      },
    ]);
  });

  it('added 的目录落成 kind=dir，excluded 透传', () => {
    const out = translateDelta(target, [{ op: 'added', name: 'sub', kind: 'dir', excluded: true }]);
    expect(out).toEqual([
      {
        type: 'add',
        parent: 'peA\0src',
        node: { ref: 'peA\0src/sub', name: 'sub', kind: 'dir', childrenLoaded: false, excluded: true },
      },
    ]);
  });

  it('childrenLoaded 的语义是「子节点是否已取回」：文件 true、目录 false', () => {
    const dir = translateDelta(target, [{ op: 'added', name: 'sub', kind: 'dir' }]);
    expect(dir[0]).toMatchObject({ type: 'add', node: { kind: 'dir', childrenLoaded: false } });

    const file = translateDelta(target, [{ op: 'added', name: 'x.ts', kind: 'file' }]);
    expect(file[0]).toMatchObject({ type: 'add', node: { kind: 'file', childrenLoaded: true } });

    // symlink 落成 file → 同样没有子节点可言。
    const link = translateDelta(target, [{ op: 'added', name: 'link', kind: 'symlink' }]);
    expect(link[0]).toMatchObject({ type: 'add', node: { kind: 'file', childrenLoaded: true } });
  });

  it('symlink 落成 kind=file（与桌面 isLeaf = !isDir 一致）', () => {
    const out = translateDelta(target, [{ op: 'added', name: 'link', kind: 'symlink' }]);
    expect(out[0]).toMatchObject({ type: 'add', node: { kind: 'file', name: 'link' } });
  });

  it('根目录下的条目：ref 只有名字那一段', () => {
    const out = translateDelta({ pe_id: 'peA', relative_path: '' }, [{ op: 'added', name: 'x.ts', kind: 'file' }]);
    expect(out[0]).toMatchObject({ parent: 'peA\0', node: { ref: 'peA\0x.ts' } });
  });

  it('renamed → 包的 rename（带 newRef）', () => {
    const out = translateDelta(target, [{ op: 'renamed', from: 'old.ts', to: 'new.ts' }]);
    expect(out).toEqual([
      {
        type: 'rename',
        parent: 'peA\0src',
        ref: 'peA\0src/old.ts',
        name: 'new.ts',
        newRef: 'peA\0src/new.ts',
      },
    ]);
  });

  it('removed → 包的 remove（ref 由父路径 + 被删名算出）', () => {
    const out = translateDelta(target, [{ op: 'removed', name: 'gone.ts' }]);
    expect(out).toEqual([{ type: 'remove', parent: 'peA\0src', ref: 'peA\0src/gone.ts' }]);
  });

  it('modified → 包的 modified', () => {
    const out = translateDelta(target, [{ op: 'modified', name: 'x.ts' }]);
    expect(out).toEqual([{ type: 'modified', parent: 'peA\0src', ref: 'peA\0src/x.ts' }]);
  });

  it('一批里多条变化按顺序翻译', () => {
    const out = translateDelta(target, [
      { op: 'added', name: 'a.ts', kind: 'file' },
      { op: 'modified', name: 'a.ts' },
      { op: 'removed', name: 'b.ts' },
    ]);
    expect(out.map((d) => d.type)).toEqual(['add', 'modified', 'remove']);
  });

  it('未知 op：警告一次、不改清单、同一批内不重复说', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const out = translateDelta(target, [
        { op: 'relinked', name: 'a.ts' },
        { op: 'relinked', name: 'b.ts' },
        { op: 'added', name: 'ok.ts', kind: 'file' },
      ]);

      // 清单只受认识的 op 影响，未知的那两条不产生任何增量。
      expect(out.map((d) => d.type)).toEqual(['add']);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('relinked');

      // 下一批里同一个 op 不再重复说（否则一屏日志淹掉别的信息）。
      translateDelta(target, [{ op: 'relinked', name: 'c.ts' }]);
      expect(warn).toHaveBeenCalledTimes(1);

      // 但换一个未知的 op 会单独说一次。
      translateDelta(target, [{ op: 'vetoed', name: 'd.ts' }]);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(String(warn.mock.calls[1][0])).toContain('vetoed');
    } finally {
      warn.mockRestore();
    }
  });

  it('认识的 op 不会触发警告', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      translateDelta(target, [
        { op: 'added', name: 'a.ts', kind: 'file' },
        { op: 'removed', name: 'b.ts' },
        { op: 'renamed', from: 'c.ts', to: 'd.ts' },
        { op: 'modified', name: 'e.ts' },
      ]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('认识的 op 但字段不全：警告一次并忽略，不静默丢弃', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(translateDelta(target, [{ op: 'added' }])).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('added');

      // 同一类不再重复说。
      expect(translateDelta(target, [{ op: 'added' }])).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
