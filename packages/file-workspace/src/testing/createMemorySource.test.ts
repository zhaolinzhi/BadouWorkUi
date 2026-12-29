import { describe, expect, it } from 'vitest';
import { createMemoryDeltaSource, createMemorySource } from './createMemorySource';

// 树必须包含**显式的 dir 条目**与至少一个深层文件：只写 file 条目的话，
// `kind` 字段与「搜索只命中文件」这半句都从未被真正断言过。
const tree = {
  'README.md': { kind: 'file' as const, content: '# hi' },
  src: { kind: 'dir' as const },
  'src/index.ts': { kind: 'file' as const, content: 'export {}' },
  'src/nested': { kind: 'dir' as const },
  'src/nested/deep.ts': { kind: 'file' as const, content: '' },
};

describe('内存数据源', () => {
  it('根目录列出直接子节点并区分 kind', async () => {
    const source = createMemorySource({ tree });
    const nodes = await source.listChildren('');
    expect(nodes.map((n) => n.name)).toEqual(['README.md', 'src']);
    // kind 决定 UI 能不能展开——它错了整棵树就点不动。
    expect(nodes.find((n) => n.name === 'src')?.kind).toBe('dir');
    expect(nodes.find((n) => n.name === 'README.md')?.kind).toBe('file');
  });

  it('目录列出自己的直接子节点并区分 kind', async () => {
    const source = createMemorySource({ tree });
    const nodes = await source.listChildren('src');
    expect(nodes.map((n) => n.name)).toEqual(['index.ts', 'nested']);
    expect(nodes.find((n) => n.name === 'nested')?.kind).toBe('dir');
    expect(nodes.find((n) => n.name === 'index.ts')?.kind).toBe('file');
  });

  it('列取失败时抛错', async () => {
    const source = createMemorySource({ tree, failPaths: ['src'] });
    await expect(source.listChildren('src')).rejects.toThrow('EACCES');
  });

  it('搜索只命中文件', async () => {
    const source = createMemorySource({ tree });
    const hits = await source.search?.('index', []);
    expect(hits?.map((h) => h.name)).toEqual(['index.ts']);
    // 目录条目也在树里，但不出现在命中结果中——这半句以前从未被断言。
    const dirHits = await source.search?.('nested', []);
    expect(dirHits).toEqual([]);
  });

  it('reveal 返回空祖先链（内存树全量可见）', async () => {
    const source = createMemorySource({ tree });
    await expect(source.reveal('src/nested/deep.ts')).resolves.toEqual([]);
  });

  it('增量推送给所有 watcher', () => {
    const source = createMemoryDeltaSource({ tree });
    const first: string[] = [];
    const second: string[] = [];
    // 「所有」必须用两个 watcher 才真正被断言——只注册一个的话，
    // 实现只通知第一个也不会被发现。
    const stopFirst = source.watch('', { onDelta: (delta) => first.push(delta.type) });
    const stopSecond = source.watch('src', { onDelta: (delta) => second.push(delta.type) });
    source.push({ type: 'rename', parent: '', ref: 'README.md', name: 'READ.md', newRef: 'READ.md' });
    stopFirst();
    source.push({ type: 'remove', parent: '', ref: 'README.md' });
    expect(first).toEqual(['rename']);
    expect(second).toEqual(['rename', 'remove']);
    stopSecond();
  });

  it('断线信号发给 watcher', () => {
    const source = createMemoryDeltaSource({ tree });
    const seen: string[] = [];
    source.watch('', { onDelta: () => {}, onStatus: (s) => seen.push(s) });
    source.setStatus('disconnected');
    source.setStatus('connected');
    expect(seen).toEqual(['disconnected', 'connected']);
  });
});
