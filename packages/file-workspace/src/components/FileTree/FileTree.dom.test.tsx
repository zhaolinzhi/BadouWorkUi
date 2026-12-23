import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryDeltaSource, createMemorySource, createObjectRefSource } from '../../testing/createMemorySource';
import { FileTree, type FileTreeHandle } from './FileTree';

const tree = {
  'README.md': { kind: 'file' as const },
  'src/index.ts': { kind: 'file' as const },
};

/** 无名根：测试只关心子节点，根标题为空不影响断言。 */
const ROOTS = [{ ref: '', name: '' }];

describe('文件树', () => {
  it('渲染根节点下的条目', async () => {
    render(<FileTree source={createMemorySource({ tree })} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
  });

  it('点击文件触发 onSelect', async () => {
    const onSelect = vi.fn();
    render(<FileTree source={createMemorySource({ tree })} roots={ROOTS} onSelect={onSelect} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    // onSelect(ref, node)：第二个参数是节点本身（宿主据此区分文件/目录）。
    expect(onSelect).toHaveBeenCalledWith(
      'README.md',
      expect.objectContaining({ ref: 'README.md', name: 'README.md', kind: 'file' })
    );
  });

  it('数据源标了 excluded 的节点，onSelect 收到的 node 上带着这个标记', async () => {
    // 包不认识「排除」是什么，只保证原样透传 —— 宿主的置灰/过滤靠这个标记。
    const onSelect = vi.fn();
    const source = createMemorySource({ tree: { '.env': { kind: 'file', excluded: true } } });
    render(<FileTree source={source} roots={ROOTS} onSelect={onSelect} />);
    await waitFor(() => expect(screen.getByText('.env')).toBeTruthy());
    fireEvent.click(screen.getByText('.env'));
    expect(onSelect.mock.calls[0]?.[1]).toMatchObject({ ref: '.env', excluded: true });
  });

  it('目录加载失败时该节点显示错误占位，其余照常', async () => {
    const source = createMemorySource({ tree, failPaths: ['src'] });
    render(<FileTree source={source} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const src = screen.getByText('src');
    fireEvent.click(src);
    await waitFor(() => expect(screen.getByTestId('tree-error-src')).toBeTruthy());
    expect(screen.getByText('README.md')).toBeTruthy();
  });

  it('断线时顶部显示提示且不清空树', async () => {
    const source = createMemoryDeltaSource({ tree });
    render(<FileTree source={source} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 展开目录建立订阅后断线（新的 watch 语义：订阅随展开建立）。
    fireEvent.click(screen.getByText('src'));
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    source.setStatus('disconnected');
    await waitFor(() => expect(screen.getByTestId('tree-connection-banner')).toBeTruthy());
    expect(screen.getByText('README.md')).toBeTruthy();
  });

  it('展开目录时才懒加载子节点', async () => {
    const listChildren = vi.fn(async (ref: string) => {
      if (ref === '') return [{ ref: 'src', name: 'src', kind: 'dir' as const }];
      return [{ ref: 'src/index.ts', name: 'index.ts', kind: 'file' as const }];
    });
    const source = { listChildren, reveal: async () => [] };
    render(<FileTree source={source} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy());
    // 目录没展开前不能去取子节点
    expect(listChildren).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('index.ts')).toBeNull();

    fireEvent.click(screen.getByText('src'));
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    expect(listChildren).toHaveBeenCalledWith('src');
  });

  it('目录加载失败后点重试会重新加载该目录', async () => {
    let failed = true;
    const listChildren = vi.fn(async (ref: string) => {
      if (ref === '') return [{ ref: 'src', name: 'src', kind: 'dir' as const }];
      if (failed) throw new Error('EACCES: src');
      return [{ ref: 'src/index.ts', name: 'index.ts', kind: 'file' as const }];
    });
    const source = { listChildren, reveal: async () => [] };
    render(<FileTree source={source} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy());

    fireEvent.click(screen.getByText('src'));
    await waitFor(() => expect(screen.getByTestId('tree-error-src')).toBeTruthy());

    failed = false;
    fireEvent.click(screen.getByText('重试'));
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    expect(screen.queryByTestId('tree-error-src')).toBeNull();
  });

  it('宿主注入的文件图标与右键菜单按节点渲染', async () => {
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        fileIconResolver={(node) => <span data-testid={`icon-${node.name}`}>{node.kind}</span>}
        renderContextMenu={(node) => <span data-testid={`menu-${node.name}`}>菜单</span>}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    expect(screen.getByTestId('icon-README.md').textContent).toBe('file');
    expect(screen.getByTestId('menu-README.md')).toBeTruthy();
  });

  it('根节点用 roots 里的 name 显示，不可达时置灰并显示状态图标', async () => {
    const source = createMemorySource({ tree });
    render(
      <FileTree
        source={source}
        roots={[
          { ref: '', name: '我的项目' },
          { ref: 'x', name: '失效目录', meta: { unavailable: true, statusIcon: <span data-testid='warn'>!</span> } },
        ]}
      />
    );
    await waitFor(() => expect(screen.getByText('我的项目')).toBeTruthy());
    expect(screen.getByText('失效目录')).toBeTruthy();
    expect(screen.getByTestId('warn')).toBeTruthy();
    // 不可达根的标题带置灰标记
    expect(screen.getByText('失效目录').closest('[data-tree-key]')?.className).toContain('unavailable');
    // 同一个标记还以 data 属性输出：CSS Module 会 hash 类名，data 属性才是构建无关的钩子
    expect(screen.getByText('失效目录').closest('[data-tree-key]')?.getAttribute('data-unavailable')).toBe('true');
    // 可达根不输出这个属性（否则所有根都置灰）
    expect(screen.getByText('我的项目').closest('[data-tree-key]')?.hasAttribute('data-unavailable')).toBe(false);
  });

  it('根标题以 roots 里的 name 为准，不回落 idOf(ref)', async () => {
    const source = createMemorySource({ tree });
    // name 与 idOf(ref) 故意不同：钉住「宿主给的 name 优先」，防止将来被
    // 「优化」成 name || idOf(ref) 之外还掺进别的兜底。
    // 根 ref 用 ''：内存数据源把 '' 当根目录，README.md 才是它的子节点。
    render(<FileTree source={source} roots={[{ ref: '', name: '宿主显示名' }]} idOf={() => 'idOf 的 id'} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    expect(screen.getByText('宿主显示名')).toBeTruthy();
    expect(screen.queryByText('idOf 的 id')).toBeNull();
  });

  it('对象型 ref 下节点 key 唯一（不全是 [object Object]）', async () => {
    const source = createObjectRefSource({ tree });
    render(<FileTree source={source} roots={[{ ref: { path: '' }, name: '' }]} idOf={(ref) => ref.path} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 根（path ''）与它的两个子节点都是带 data-tree-key 的行：三个 id 必须互不相同。
    const keys = [...document.querySelectorAll('[data-tree-key]')].map((el) => el.getAttribute('data-tree-key'));
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(keys).not.toContain('[object Object]');
  });

  it('通过 ref 暴露 reveal，能展开祖先链并选中目标', async () => {
    // createMemorySource 的 reveal 返回空数组（内存树全量可见），所以这里用
    // 自造 source：祖先链是 ['a', 'a/b']。
    const source = {
      listChildren: async (ref: string) =>
        ref === ''
          ? [{ ref: 'a', name: 'a', kind: 'dir' as const }]
          : ref === 'a'
            ? [{ ref: 'a/b', name: 'b', kind: 'dir' as const }]
            : [{ ref: 'a/b/c.ts', name: 'c.ts', kind: 'file' as const }],
      reveal: async () => ['a', 'a/b'],
    };
    const ref = React.createRef<FileTreeHandle<string>>();
    render(<FileTree ref={ref} source={source} roots={[{ ref: '', name: '' }]} />);
    await waitFor(() => expect(screen.getByText('a')).toBeTruthy());
    await ref.current!.reveal('a/b/c.ts');
    // 祖先链被展开 → c.ts 出现在树上
    await waitFor(() => expect(screen.getByText('c.ts')).toBeTruthy());
  });

  it('reveal 展开祖先链时同时把目标节点选中', async () => {
    const source = {
      listChildren: async (ref: string) =>
        ref === ''
          ? [{ ref: 'a', name: 'a', kind: 'dir' as const }]
          : [{ ref: 'a/c.ts', name: 'c.ts', kind: 'file' as const }],
      reveal: async () => ['a'],
    };
    const ref = React.createRef<FileTreeHandle<string>>();
    render(<FileTree ref={ref} source={source} roots={[{ ref: '', name: '' }]} />);
    await waitFor(() => expect(screen.getByText('a')).toBeTruthy());
    await ref.current!.reveal('a/c.ts');
    await waitFor(() => expect(screen.getByText('c.ts')).toBeTruthy());
    // 只展开不选中等于没定位：宿主还要靠它给出「当前在哪」的答案。
    // Arco 的选中/展开态挂在**节点容器**上，`data-tree-key` 在容器内部的标题
    // span 上，所以要从标题往上找到带 `arco-tree-node` 的那一层再断言。
    const row = (name: string) => screen.getByText(name).closest('.arco-tree-node') as HTMLElement;
    expect(row('c.ts').className).toContain('arco-tree-node-selected');
    // 祖先链上的目录也被展开了（子节点因此可见），不是只把目标高亮出来。
    expect(row('a').className).toContain('arco-tree-node-expanded');
  });

  it('expand / collapse / select 都通过 ref 暴露', async () => {
    const source = {
      listChildren: async (ref: string) =>
        ref === ''
          ? [{ ref: 'a', name: 'a', kind: 'dir' as const }]
          : [{ ref: 'a/c.ts', name: 'c.ts', kind: 'file' as const }],
      reveal: async () => [],
    };
    const ref = React.createRef<FileTreeHandle<string>>();
    render(<FileTree ref={ref} source={source} roots={[{ ref: '', name: '' }]} />);
    await waitFor(() => expect(screen.getByText('a')).toBeTruthy());
    expect(screen.queryByText('c.ts')).toBeNull();
    const row = (name: string) => screen.getByText(name).closest('.arco-tree-node') as HTMLElement;

    await ref.current!.expand('a');
    await waitFor(() => expect(screen.getByText('c.ts')).toBeTruthy());
    expect(row('a').className).toContain('arco-tree-node-expanded');

    // collapse 收回子节点：折叠态由 store 持有，不是一次性的 DOM 操作。
    ref.current!.collapse('a');
    await waitFor(() => expect(screen.queryByText('c.ts')).toBeNull());
    expect(row('a').className).not.toContain('arco-tree-node-expanded');

    // 重新展开后能再选中：证明 collapse 没有把树搞坏。
    await ref.current!.expand('a');
    await waitFor(() => expect(screen.getByText('c.ts')).toBeTruthy());
    ref.current!.select('a/c.ts');
    await waitFor(() => expect(row('c.ts').className).toContain('arco-tree-node-selected'));

    ref.current!.select(null);
    await waitFor(() => expect(row('c.ts').className).not.toContain('arco-tree-node-selected'));
  });
});
