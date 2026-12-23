import { describe, expect, it } from 'vitest';
import { applyDelta, collectRefs, sortNodes, withChildren, withError, type TreeSnapshot } from './treeModel';
import type { FileTreeNode } from '../core/types';

const empty: TreeSnapshot<string> = { roots: [], children: new Map(), errors: new Map(), modified: new Set() };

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

describe('排序', () => {
  it('目录优先，同类按名称大小写不敏感排序', () => {
    const nodes = [
      { ref: 'b.ts', name: 'b.ts', kind: 'file' as const },
      { ref: 'Zed', name: 'Zed', kind: 'dir' as const },
      { ref: 'a.ts', name: 'a.ts', kind: 'file' as const },
      { ref: 'abc', name: 'abc', kind: 'dir' as const },
    ];
    expect(sortNodes(nodes).map((n) => n.name)).toEqual(['abc', 'Zed', 'a.ts', 'b.ts']);
  });
});

describe('增量后的顺序', () => {
  it('add 之后仍保持目录优先与名称序', () => {
    let snapshot = withChildren({ roots: [], children: new Map(), errors: new Map(), modified: new Set() }, 'd', [
      { ref: 'd/b.ts', name: 'b.ts', kind: 'file' as const },
    ]);
    snapshot = applyDelta(snapshot, {
      type: 'add',
      parent: 'd',
      node: { ref: 'd/a', name: 'a', kind: 'dir' as const },
    });
    expect(snapshot.children.get('d')?.map((n) => n.name)).toEqual(['a', 'b.ts']);
  });
});

describe('modified 增量', () => {
  it('标记节点已变更，不改变结构', () => {
    const snapshot = applyDelta(
      { roots: [], children: new Map(), errors: new Map(), modified: new Set() },
      {
        type: 'modified',
        parent: 'd',
        ref: 'd/a.ts',
      }
    );
    expect([...snapshot.modified]).toEqual(['d/a.ts']);
    expect(snapshot.children.size).toBe(0);
  });
});

describe('rename 之后仍有序', () => {
  it('改名后按新名称重排', () => {
    let snapshot = withChildren({ roots: [], children: new Map(), errors: new Map(), modified: new Set() }, 'd', [
      { ref: 'd/b', name: 'b', kind: 'file' as const },
      { ref: 'd/c', name: 'c', kind: 'file' as const },
    ]);
    snapshot = applyDelta(snapshot, { type: 'rename', parent: 'd', ref: 'd/b', name: 'z' });
    expect(snapshot.children.get('d')?.map((n) => n.name)).toEqual(['c', 'z']);
  });
});

describe('modified 的生命周期', () => {
  it('withChildren 与 withError 都不清除 modified', () => {
    // 语义是「只增不减」：清除是宿主的消费协议，包不提供入口。
    // 这条断言同时锁住注释与实现一致 —— 谁在 withChildren 里加一句
    // modified.delete(ref)，这里会红。
    const marked = applyDelta(
      { roots: [], children: new Map(), errors: new Map(), modified: new Set() },
      {
        type: 'modified',
        parent: 'd',
        ref: 'd/a.ts',
      }
    );
    expect([...marked.modified]).toEqual(['d/a.ts']);
    const reloaded = withChildren(marked, 'd', [{ ref: 'd/a.ts', name: 'a.ts', kind: 'file' as const }]);
    expect([...reloaded.modified]).toEqual(['d/a.ts']);
    const failed = withError(reloaded, 'd', 'EACCES');
    expect([...failed.modified]).toEqual(['d/a.ts']);
  });
});
