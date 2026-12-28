import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { FilePreviewAdapter, FileTreeSource } from '../../core/ports';
import { FileWorkspace } from './FileWorkspace';

const searchMock = vi.fn(async () => [{ ref: 'README.md', name: 'README.md' }]);

/** 无名根：测试只关心子节点，根标题为空不影响断言。 */
const ROOTS = [{ ref: '', name: '' }];

const source: FileTreeSource<string> = {
  listChildren: vi.fn(async () => [{ ref: 'README.md', name: 'README.md', kind: 'file' as const }]),
  reveal: vi.fn(async () => []),
  search: searchMock,
};

const adapter: FilePreviewAdapter<string> = {
  read: vi.fn(async () => ({ content: '# 文档', contentType: 'markdown' as const, metadata: { title: 'README.md' } })),
  save: vi.fn(async () => ({ kind: 'ok' as const })),
};

/**
 * 受控搜索值的宿主夹具。
 *
 * 模拟真实用法：宿主自己持有 `searchValue`，输入变化时写回；点中命中后
 * （`onPick`）把它清成 `''`——这是组合件路径下清空搜索框的唯一通路。
 */
const ControlledSearchHost = () => {
  const [searchValue, setSearchValue] = React.useState('');
  return (
    <FileWorkspace
      source={source}
      preview={adapter}
      roots={ROOTS}
      searchValue={searchValue}
      onSearchValueChange={setSearchValue}
      onPick={() => setSearchValue('')}
    />
  );
};

/**
 * 宿主注入的可编辑 viewer。内置 CodeViewer 在 jsdom 里不好驱动，
 * 用 textarea 触发 onChange 即可制造脏内容。
 */
const EditableCodeViewer = ({ content, onChange }: { content: string; onChange?: (next: string) => void }) => (
  <textarea data-testid='host-editor' value={content} onChange={(e) => onChange?.(e.target.value)} />
);

describe('组合件', () => {
  it('同时渲染树与预览', async () => {
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
  });

  it('点击树中的文件在预览区打开', async () => {
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(screen.getByText('文档')).toBeTruthy());
  });

  it('点开目录不进预览，预览区保持没有打开的文件', async () => {
    const dirSource: FileTreeSource<string> = {
      listChildren: vi.fn(async (ref: string) => {
        if (ref === '') {
          return [
            { ref: 'src', name: 'src', kind: 'dir' as const },
            { ref: 'README.md', name: 'README.md', kind: 'file' as const },
          ];
        }
        return [{ ref: 'src/a.ts', name: 'a.ts', kind: 'file' as const }];
      }),
      reveal: vi.fn(async () => []),
    };
    render(<FileWorkspace source={dirSource} preview={adapter} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy());
    fireEvent.click(screen.getByText('src'));
    // 目录被展开（子节点出现），但预览区不读目录内容
    await waitFor(() => expect(screen.getByText('a.ts')).toBeTruthy());
    expect(screen.getByText('没有打开的文件')).toBeTruthy();
    expect(adapter.read).not.toHaveBeenCalledWith('src');
  });

  it('搜索框按文件名搜索', async () => {
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    const input = screen.getByPlaceholderText('按文件名搜索');
    fireEvent.change(input, { target: { value: 'read' } });
    await waitFor(() => expect(searchMock).toHaveBeenCalled());
  });

  it('点中搜索命中会在预览区打开该文件', async () => {
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText('按文件名搜索'), { target: { value: 'read' } });
    await waitFor(() => expect(screen.getByTestId('file-search-hits')).toBeTruthy());
    fireEvent.click(screen.getByTestId('file-search-hit-README.md'));
    await waitFor(() => expect(screen.getByText('文档')).toBeTruthy());
  });

  it('onSave 透传到预览面板：宿主接管保存后脏点消失', async () => {
    const onSave = vi.fn(async () => ({ kind: 'ok' as const }));
    const readAdapter: FilePreviewAdapter<string> = {
      read: vi.fn(async () => ({
        content: '原始内容',
        contentType: 'code' as const,
        metadata: { title: 'a.ts', fileName: 'a.ts' },
      })),
      save: vi.fn(async () => ({ kind: 'ok' as const })),
    };
    render(
      <FileWorkspace
        source={source}
        preview={readAdapter}
        roots={ROOTS}
        viewers={{ code: EditableCodeViewer }}
        onSave={onSave}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());

    // 改内容 → 脏点亮起
    fireEvent.change(screen.getByTestId('host-editor'), { target: { value: '改过的内容' } });
    await waitFor(() => expect(screen.getByTitle('有未保存的修改')).toBeTruthy());

    // 保存由宿主执行，回传 ok → 脏点灭
    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('README.md', '改过的内容', 'README.md'));
    await waitFor(() => expect(screen.queryByTitle('有未保存的修改')).toBeNull());
    // 宿主接管后不再走 adapter.save
    expect(readAdapter.save).not.toHaveBeenCalled();
  });

  it('关掉 tab 后再点同一个文件会重新打开', async () => {
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(screen.getByText('文档')).toBeTruthy());

    // 关掉 tab
    fireEvent.click(screen.getByTitle('关闭'));
    await waitFor(() => expect(screen.getByText('没有打开的文件')).toBeTruthy());

    // 再点树上同一个文件：必须重新打开（而不是毫无反应）
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(screen.getByText('文档')).toBeTruthy());
  });

  it('resolveAssetUrl 透传到预览面板：markdown 相对图片被解析', async () => {
    // 桌面的 markdown 里有相对图片地址（`![](img/x.png)`），要宿主解析成可加载的
    // URL。组合件必须把这一路透传给 FilePreviewPanel——不透传的话图片全部加载不出来。
    const mdAdapter: FilePreviewAdapter<string> = {
      read: vi.fn(async () => ({
        content: '![图](img/x.png)',
        contentType: 'markdown' as const,
        metadata: { title: 'doc.md' },
      })),
      save: vi.fn(async () => ({ kind: 'ok' as const })),
    };
    const { container } = render(
      <FileWorkspace
        source={source}
        preview={mdAdapter}
        roots={ROOTS}
        resolveAssetUrl={(src) => `https://cdn/${src}`}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(container.querySelector('img')).toBeTruthy());
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://cdn/img/x.png');
  });

  it('onSave 回传 conflict 时显示冲突提示', async () => {
    const onSave = vi.fn(async () => ({ kind: 'conflict' as const }));
    const readAdapter: FilePreviewAdapter<string> = {
      read: vi.fn(async () => ({
        content: '原始内容',
        contentType: 'code' as const,
        metadata: { title: 'a.ts', fileName: 'a.ts' },
      })),
      save: vi.fn(async () => ({ kind: 'ok' as const })),
    };
    render(
      <FileWorkspace
        source={source}
        preview={readAdapter}
        roots={ROOTS}
        viewers={{ code: EditableCodeViewer }}
        onSave={onSave}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.click(screen.getByText('README.md'));
    await waitFor(() => expect(screen.getByTestId('host-editor')).toBeTruthy());

    fireEvent.click(screen.getByText('保存'));
    await waitFor(() => expect(screen.getByText('文件已被其他改动更新，保存被拒绝')).toBeTruthy());
  });

  it('搜索命中后树定位到该节点（展开祖先链）', async () => {
    const source: FileTreeSource<string> = {
      listChildren: async (ref: string) =>
        ref === ''
          ? [{ ref: 'a', name: 'a', kind: 'dir' as const }]
          : [{ ref: 'a/c.ts', name: 'c.ts', kind: 'file' as const }],
      reveal: vi.fn(async () => ['a']),
      search: async () => [{ ref: 'a/c.ts', name: 'c.ts' }],
    };
    const adapter: FilePreviewAdapter<string> = {
      read: async () => ({ content: '', contentType: 'code' as const }),
      save: async () => ({ kind: 'ok' as const }),
    };
    render(<FileWorkspace source={source} preview={adapter} roots={ROOTS} />);
    await screen.findByPlaceholderText('按文件名搜索');
    fireEvent.change(screen.getByPlaceholderText('按文件名搜索'), { target: { value: 'c' } });
    const hit = await screen.findByText('c.ts');
    fireEvent.click(hit);
    // 祖先 'a' 被展开 → 树上出现 a/c.ts 这一行。
    //
    // 断言**限定在树里**，而不是数「c.ts 出现了几次」：预览 tab 的标题会回落
    // `String(id)`（previewStore 的 `title ?? String(id)`），在宿主 adapter 不给
    // `metadata.title` / `fileName` 时它**也是 'c.ts'**。当前这份夹具的 read 不返回
    // metadata，所以 tab 标题没撞名、数次数尚且可靠——但那是夹具的巧合，不是断言
    // 的性质。改成「树里必须有这一行」后，换任何夹具都成立。
    await waitFor(() => {
      const tree = screen.getByTestId('file-tree');
      const rows = [...tree.querySelectorAll('.arco-tree-node')].map((el) => el.textContent ?? '');
      expect(rows.some((text) => text.includes('c.ts'))).toBe(true);
    });
    // 顺带钉住「祖先真的展开了」：'a' 这一行是展开态，不是只把目标高亮出来。
    const tree = screen.getByTestId('file-tree');
    const aRow = [...tree.querySelectorAll('.arco-tree-node')].find((el) => el.textContent === 'a');
    expect(aRow?.className).toContain('arco-tree-node-expanded');
  });

  it('定位失败（source.reveal 抛错）时仍然打开预览，且不冒 unhandled rejection', async () => {
    const source: FileTreeSource<string> = {
      listChildren: async (ref: string) =>
        ref === ''
          ? [{ ref: 'a', name: 'a', kind: 'dir' as const }]
          : [{ ref: 'a/c.ts', name: 'c.ts', kind: 'file' as const }],
      reveal: vi.fn(async () => {
        throw new Error('定位不了');
      }),
      search: async () => [{ ref: 'a/c.ts', name: 'c.ts' }],
    };
    const readAdapter: FilePreviewAdapter<string> = {
      read: vi.fn(async () => ({ content: '正文', contentType: 'code' as const })),
      save: async () => ({ kind: 'ok' as const }),
    };
    render(<FileWorkspace source={source} preview={readAdapter} roots={ROOTS} />);
    fireEvent.change(screen.getByPlaceholderText('按文件名搜索'), { target: { value: 'c' } });
    fireEvent.click(await screen.findByText('c.ts'));
    // 树定不了位不该连累预览：文件照样打开。
    await waitFor(() => expect(screen.getByText('正文')).toBeTruthy());
    // 关键在「不抛出去」：handlePick 是 React 点击回调，promise reject 没人接
    // 就是一条 unhandled rejection（vitest 会因此把整个文件判成失败）。
    expect(source.reveal).toHaveBeenCalled();
  });

  it('拖拽三件套透传给树：拖到节点 / 拖到空白处 / 图标解析器', async () => {
    // I3：组合件此前漏透了这 4 个 prop——FileTree 单独用时能接拖拽，
    // 组合件里接了却毫无反应。
    const onDropFiles = vi.fn();
    const onDropFilesAtRoot = vi.fn();
    const fileIconResolver = vi.fn((node: { name: string }) => <i data-testid={`icon-${node.name}`} />);
    render(
      <FileWorkspace
        source={source}
        preview={adapter}
        roots={ROOTS}
        resolveDroppedFiles={() => ['/abs/a.ts']}
        onDropFiles={onDropFiles}
        onDropFilesAtRoot={onDropFilesAtRoot}
        fileIconResolver={fileIconResolver}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 图标解析器按节点渲染
    expect(screen.getByTestId('icon-README.md')).toBeTruthy();

    // 拖到节点标题上：节点级回调收到，容器级不参与
    const node = screen.getByText('README.md').closest('[data-tree-key]')!;
    fireEvent.drop(node, { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFiles).toHaveBeenCalledWith('README.md', ['/abs/a.ts']);
    expect(onDropFilesAtRoot).not.toHaveBeenCalled();

    // 拖到树的空白处：容器级回调收到
    fireEvent.drop(screen.getByTestId('file-tree'), { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFilesAtRoot).toHaveBeenCalledWith(['/abs/a.ts']);
  });

  it('对象型 ref + stateAdapter：组合件恢复后目录能展开、能折叠', async () => {
    // 端到端钉 C1 的组件层路径：FileWorkspace 的 stateAdapter / idOf 都要
    // 一路透传到自建 store，恢复出来的反序列化副本要能归一回树上的实例。
    type ObjectTree = Record<string, { kind: 'dir' | 'file' }>;
    const objectTree: ObjectTree = {
      a: { kind: 'dir' },
      'a/b.ts': { kind: 'file' },
    };
    const objectSource: FileTreeSource<{ path: string }> = {
      listChildren: async (ref) => {
        const prefix = ref.path === '' ? '' : `${ref.path}/`;
        const names = new Set<string>();
        for (const key of Object.keys(objectTree)) {
          if (!key.startsWith(prefix)) continue;
          const rest = key.slice(prefix.length);
          if (!rest) continue;
          names.add(rest.split('/')[0]);
        }
        return [...names].toSorted().map((name) => {
          const path = `${prefix}${name}`;
          const isDir = objectTree[path]?.kind === 'dir';
          return { ref: { path }, name, kind: isDir ? ('dir' as const) : ('file' as const) };
        });
      },
      reveal: async () => [],
    };
    type State = { expanded?: { path: string }[]; selected?: { path: string } | null } | null;
    let stored: State = null;
    const stateAdapter = {
      load: (): State => stored,
      save: (s: { expanded: { path: string }[]; selected: { path: string } | null }) => {
        stored = JSON.parse(JSON.stringify(s));
      },
    };
    // 预览 adapter 与 ref 类型无关（本用例不打开文件），借 string 版即可。
    const preview = adapter as unknown as FilePreviewAdapter<{ path: string }>;
    const idOf = (ref: { path: string }) => ref.path;

    const { unmount } = render(
      <FileWorkspace
        source={objectSource}
        preview={preview}
        roots={[{ ref: { path: '' }, name: '' }]}
        stateAdapter={stateAdapter}
        idOf={idOf}
      />
    );
    // 展开 a → 状态落盘
    await waitFor(() => expect(screen.getByText('a')).toBeTruthy());
    fireEvent.click(screen.getByText('a'));
    await waitFor(() => expect(screen.getByText('b.ts')).toBeTruthy());
    await waitFor(() => expect(stored?.expanded?.map((r) => r.path)).toContain('a'));
    unmount();

    // 重挂载（模拟重开会话）：store 重建，从磁盘恢复。目录必须**展开且看得见子节点**，
    // 不能是「展开着却空着」。
    render(
      <FileWorkspace
        source={objectSource}
        preview={preview}
        roots={[{ ref: { path: '' }, name: '' }]}
        stateAdapter={stateAdapter}
        idOf={idOf}
      />
    );
    await waitFor(() => {
      const tree = screen.getByTestId('file-tree');
      expect(screen.getByText('b.ts')).toBeTruthy();
      const aRow = [...tree.querySelectorAll('.arco-tree-node')].find((el) => el.textContent === 'a');
      expect(aRow?.className).toContain('arco-tree-node-expanded');
    });

    // 恢复出来的目录必须**能折叠**（反序列化副本打不中展开记录就是永远收不起来）。
    fireEvent.click(screen.getByText('a'));
    await waitFor(() => expect(screen.queryByText('b.ts')).toBeNull());
  });

  it('受控的搜索值：点中命中后宿主把它清空，搜索框跟着空', async () => {
    // I2：组合件此前没把受控 `value` 透传给搜索框——宿主在组合件路径上
    // **没有任何办法**清空搜索框（结果列表会一直盖着已定位的树）。
    render(<ControlledSearchHost />);
    // 受控模式下输入框的值由宿主给：宿主写回什么，它就显示什么。
    fireEvent.change(screen.getByPlaceholderText('按文件名搜索'), { target: { value: 'read' } });
    await waitFor(() => expect(screen.getByTestId('file-search-hits')).toBeTruthy());
    expect((screen.getByPlaceholderText('按文件名搜索') as HTMLInputElement).value).toBe('read');

    // 点中命中 → 宿主的 onPick 把 searchValue 清成 '' → 搜索框空了。
    fireEvent.click(screen.getByTestId('file-search-hit-README.md'));
    await waitFor(() => expect((screen.getByPlaceholderText('按文件名搜索') as HTMLInputElement).value).toBe(''));
  });

  it('透传右键菜单项给树', async () => {
    render(
      <FileWorkspace
        source={source}
        preview={adapter}
        roots={ROOTS}
        contextMenuItems={() => [{ key: 'add-note', label: '添加到笔记' }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    expect(screen.getByText('添加到笔记')).toBeTruthy();
  });
});
