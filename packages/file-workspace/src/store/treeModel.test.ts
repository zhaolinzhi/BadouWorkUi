import { describe, expect, it } from 'vitest';
import {
  applyDelta,
  collectRefs,
  collectSubtreeRefs,
  migrateSubtreeRefs,
  sortNodes,
  withChildren,
  withError,
  type TreeSnapshot,
} from './treeModel';
import type { FileTreeNode } from '../core/types';

const empty: TreeSnapshot<string> = { roots: [], children: new Map(), errors: new Map(), modified: new Set() };

/**
 * 宿主侧的身份迁移规则：只换「位于该目录子树内」的 ref，其余原样返回。
 *
 * 「哪些 ref 属于子树」由宿主判定（包内不认识 NodeRef 的结构），所以这里
 * 模拟的是宿主会写的实现，而不是包内的猜测。
 */
const hostRename =
  (oldRef: string, newRef: string) =>
  (ref: string): string => {
    if (ref === oldRef) return newRef;
    if (!ref.startsWith(`${oldRef}/`)) return ref;
    return `${newRef}${ref.slice(oldRef.length)}`;
  };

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
    const snap = applyDelta(base, { type: 'rename', parent: 'a', ref: 'a/b', name: 'c', newRef: 'a/c' });
    expect(snap.children.get('a')?.[0].name).toBe('c');
  });

  it('父节点未加载时增量被忽略', () => {
    // add / rename 需要父节点的 children 列表才落得下；父节点没加载时无处可落。
    const added = applyDelta(empty, { type: 'add', parent: 'a', node: { ref: 'a/b', name: 'b', kind: 'file' } });
    expect(added.children.size).toBe(0);
    const renamed = applyDelta(empty, { type: 'rename', parent: 'a', ref: 'a/b', name: 'c', newRef: 'a/c' });
    expect(renamed.children.size).toBe(0);
  });

  it('父节点未加载时 remove 仍清掉子树自己的记录', () => {
    // 父节点没加载只说明「那个节点当前不在可见的树里」，不代表子树里已加载的
    // 记录该留着——留着就是悬空引用。
    let snapshot = withChildren(empty, 'a/b', [{ ref: 'a/b/c.ts', name: 'c.ts', kind: 'file' as const }]);
    snapshot = applyDelta(snapshot, { type: 'remove', parent: 'a', ref: 'a/b' });
    expect(snapshot.children.has('a/b')).toBe(false);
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
    snapshot = applyDelta(snapshot, { type: 'rename', parent: 'd', ref: 'd/b', name: 'z', newRef: 'd/z' });
    expect(snapshot.children.get('d')?.map((n) => n.name)).toEqual(['c', 'z']);
  });
});

describe('级联清理', () => {
  it('remove 会清掉已加载的整棵子树', () => {
    let snapshot = withChildren({ roots: [], children: new Map(), errors: new Map(), modified: new Set() }, 'd', [
      { ref: 'd/sub', name: 'sub', kind: 'dir' as const },
    ]);
    snapshot = withChildren(snapshot, 'd/sub', [{ ref: 'd/sub/x.ts', name: 'x.ts', kind: 'file' as const }]);
    const doomed = collectSubtreeRefs(snapshot, 'd/sub');
    expect([...doomed].toSorted()).toEqual(['d/sub', 'd/sub/x.ts']);
    const cleaned = applyDelta(snapshot, { type: 'remove', parent: 'd', ref: 'd/sub' });
    expect(cleaned.children.has('d/sub')).toBe(false);
    expect(cleaned.children.has('d/sub/x.ts')).toBe(false);
    expect(cleaned.children.get('d')).toHaveLength(0);
  });

  it('级联沿已加载的路径走：中间目录未加载时，更深处的已加载数据收不到', () => {
    // 'd/mid' 自己没加载过（children 里没有它的条目），但 'd/mid/deep' 加载了。
    // 从 'd/mid' 出发遍历不到 'd/mid/deep' —— 级联的边界是「已加载的那部分
    // 子树」，不是「整棵子树」。这条锁住 README 与注释里写明的边界。
    let snapshot = withChildren({ roots: [], children: new Map(), errors: new Map(), modified: new Set() }, 'd', [
      { ref: 'd/mid', name: 'mid', kind: 'dir' as const },
    ]);
    snapshot = withChildren(snapshot, 'd/mid/deep', [{ ref: 'd/mid/deep/x.ts', name: 'x.ts', kind: 'file' as const }]);
    expect(collectSubtreeRefs(snapshot, 'd/mid').has('d/mid/deep')).toBe(false);

    const cleaned = applyDelta(snapshot, { type: 'remove', parent: 'd', ref: 'd/mid' });
    expect(cleaned.children.has('d/mid')).toBe(false);
    // 更深处的记录残留 —— 这是已知的边界，README 里写明了。
    expect(cleaned.children.has('d/mid/deep')).toBe(true);
  });
});

describe('目录改名后的前缀迁移', () => {
  it('子树的 children / expanded / modified 都换到新前缀', () => {
    let snapshot = withChildren({ roots: [], children: new Map(), errors: new Map(), modified: new Set() }, 'd', [
      { ref: 'd/old/sub', name: 'sub', kind: 'dir' as const },
    ]);
    snapshot = withChildren(snapshot, 'd/old/sub', [{ ref: 'd/old/sub/x.ts', name: 'x.ts', kind: 'file' as const }]);
    // 与子树无关的条目：兄弟目录、以及同前缀但不同分支的节点都不该被误伤。
    snapshot = withChildren(snapshot, 'd/other', [{ ref: 'd/other/y.ts', name: 'y.ts', kind: 'file' as const }]);
    snapshot = withChildren(snapshot, 'd-old/z.ts', [{ ref: 'd-old/z.ts/w.ts', name: 'w.ts', kind: 'file' as const }]);

    const migrated = migrateSubtreeRefs(
      snapshot,
      new Set(['d/old', 'd/old/sub', 'd/other', 'd']),
      'd/old',
      'd/new',
      hostRename('d/old', 'd/new')
    );

    expect([...migrated.snapshot.children.keys()].toSorted()).toEqual(['d', 'd-old/z.ts', 'd/new/sub', 'd/other']);
    expect(migrated.snapshot.children.get('d/new/sub')).toHaveLength(1);
    expect([...migrated.expanded].toSorted()).toEqual(['d', 'd/new', 'd/new/sub', 'd/other']);
    // 节点对象上的 ref 也要换：不然 UI 渲染出的 key 还是旧身份，与 children map 对不上。
    expect(migrated.snapshot.children.get('d')?.map((n) => n.ref)).toEqual(['d/new/sub']);
    expect(migrated.snapshot.children.get('d/new/sub')?.map((n) => n.ref)).toEqual(['d/new/sub/x.ts']);
  });

  it('子树里的 modified 标记跟着换前缀', () => {
    const snapshot = applyDelta(withChildren(empty, 'd/old', []), {
      type: 'modified',
      parent: 'd/old',
      ref: 'd/old/a.ts',
    });
    const migrated = migrateSubtreeRefs(snapshot, new Set(), 'd/old', 'd/new', hostRename('d/old', 'd/new'));
    expect([...migrated.snapshot.modified]).toEqual(['d/new/a.ts']);
  });

  it('mapRef 给快照之外的状态（选中项）用', () => {
    const snapshot = withChildren(empty, 'd/old', [{ ref: 'd/old/a.ts', name: 'a.ts', kind: 'file' as const }]);
    const migrated = migrateSubtreeRefs(snapshot, new Set(), 'd/old', 'd/new', hostRename('d/old', 'd/new'));
    expect(migrated.mapRef('d/old/a.ts')).toBe('d/new/a.ts');
    expect(migrated.mapRef('d/other.ts')).toBe('d/other.ts');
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
