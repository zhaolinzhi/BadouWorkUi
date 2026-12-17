import { describe, expect, it } from 'vitest';
import { applyDelta, collectRefs, withChildren, withError, type TreeSnapshot } from './treeModel';
import type { FileTreeNode } from '../core/types';

const empty = { roots: [], children: new Map(), errors: new Map() };

describe('树的纯模型', () => {
  it('写入子节点后能读到', () => {
    const snap = withChildren(empty, 'a', [{ ref: 'a/b', name: 'b', kind: 'file' }]);
    expect(snap.children.get('a')).toHaveLength(1);
  });

  it('写入错误时错误映射里有该目录', () => {
    const snap = withError(empty, 'a', 'EACCES');
    expect(snap.errors.get('a')).toBe('EACCES');
  });

  it('成功加载后清除该目录的旧错误', () => {
    const snap = withChildren(withError(empty, 'a', 'EACCES'), 'a', []);
    expect(snap.errors.has('a')).toBe(false);
  });

  it('增量新增节点', () => {
    const snap = applyDelta(withChildren(empty, 'a', []), {
      type: 'add',
      parent: 'a',
      node: { ref: 'a/b', name: 'b', kind: 'file' },
    });
    expect(snap.children.get('a')).toHaveLength(1);
  });

  it('增量删除节点', () => {
    const base = withChildren(empty, 'a', [{ ref: 'a/b', name: 'b', kind: 'file' }]);
    const snap = applyDelta(base, { type: 'remove', parent: 'a', ref: 'a/b' });
    expect(snap.children.get('a')).toHaveLength(0);
  });

  it('增量重命名节点', () => {
    const base = withChildren(empty, 'a', [{ ref: 'a/b', name: 'b', kind: 'file' }]);
    const snap = applyDelta(base, { type: 'rename', parent: 'a', ref: 'a/b', name: 'c' });
    expect(snap.children.get('a')?.[0].name).toBe('c');
  });

  it('父节点未加载时增量被忽略', () => {
    const snap = applyDelta(empty, { type: 'remove', parent: 'a', ref: 'a/b' });
    expect(snap.children.size).toBe(0);
  });

  it('某个目录加载失败不影响其余目录', () => {
    const base = withChildren(empty, 'b', [{ ref: 'b/c', name: 'c', kind: 'file' }]);
    const snap = withError(base, 'a', 'EACCES');
    expect(snap.errors.get('a')).toBe('EACCES');
    expect(snap.errors.has('b')).toBe(false);
    expect(snap.children.get('b')).toHaveLength(1);
  });

  it('收集所有已加载节点', () => {
    // 树必须真的挂在 roots 上：collectRefs 是深度优先遍历 roots，
    // 只往 children 里塞子节点、roots 空着的话会返回空集。
    const root: FileTreeNode<string> = { ref: 'a', name: 'a', kind: 'dir' };
    let snap: TreeSnapshot<string> = { ...empty, roots: [root] };
    snap = withChildren(snap, 'a', [{ ref: 'a/b', name: 'b', kind: 'dir' }]);
    snap = withChildren(snap, 'a/b', [{ ref: 'a/b/c', name: 'c', kind: 'file' }]);
    expect([...collectRefs(snap)]).toEqual(['a', 'a/b', 'a/b/c']);
  });
});
