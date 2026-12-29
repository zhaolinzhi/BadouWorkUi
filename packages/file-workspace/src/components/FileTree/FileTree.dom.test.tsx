import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryDeltaSource, createMemorySource, createObjectRefSource } from '../../testing/createMemorySource';
import { createTreeStore } from '../../store/treeStore';
import { FileWorkspaceLabelsProvider } from '../../i18n/useLabels';
import { FileTree, type FileTreeHandle } from './FileTree';

const tree = {
  'README.md': { kind: 'file' as const },
  'src/index.ts': { kind: 'file' as const },
};

/** 无名根：测试只关心子节点，根标题为空不影响断言。 */
const ROOTS = [{ ref: '', name: '' }];

/**
 * 节点的标题行（带 `data-tree-key` 的那个 span）。
 *
 * 提到模块作用域：它不捕获任何父作用域的东西，定义在 `it` 里只会让
 * `consistent-function-scoping` 报警。
 */
const titleRow = (name: string) => screen.getByText(name).closest('[data-tree-key]') as HTMLElement;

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
    // 目录没展开前不能去取子节点。
    //
    // **2 次不是 1 次**：`init` 对根调一次 `listChildren`，根默认展开时
    // `expand('')` 又调一次（现在的语义是「每次展开都重新拉取」，用来刷新
    // 折叠期间到达的增量）。`src` 自己的那一次要等用户点开才发生——这里断言
    // 的是「没点 src 之前，src 的内容没被取过」。
    expect(listChildren.mock.calls.map((c) => c[0])).toEqual(['', '']);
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

  it('宿主注入的文件图标按节点渲染', async () => {
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        fileIconResolver={(node) => <span data-testid={`icon-${node.name}`}>{node.kind}</span>}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    expect(screen.getByTestId('icon-README.md').textContent).toBe('file');
  });

  /**
   * 图标解析器的第二个参数带节点的**展开态**。
   *
   * 文件夹的图标通常分「合上 / 展开」两张（桌面就是 `getFolderIconName(expanded)`）。
   * 没有这个参数，文件夹图标永远画成合上的 —— 展开了一个目录却看不出它开着。
   */
  it('fileIconResolver 拿到节点的展开态', async () => {
    const seen: boolean[] = [];
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        fileIconResolver={(_node, ctx) => {
          seen.push(ctx.expanded);
          return <span>icon</span>;
        }}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 根默认展开 → 根的图标回调拿到 expanded=true
    await waitFor(() => expect(seen.some((v) => v === true)).toBe(true));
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

  it('拖到节点上时把路径交给宿主', async () => {
    const onDropFiles = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        resolveDroppedFiles={(_e) => ['/abs/a.ts']}
        onDropFiles={onDropFiles}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const node = screen.getByText('README.md').closest('[data-tree-key]')!;
    fireEvent.dragOver(node);
    fireEvent.drop(node, { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFiles).toHaveBeenCalledWith('README.md', ['/abs/a.ts']);
  });

  it('路径由宿主的 resolveDroppedFiles 解析，宿主说「不支持」时什么都不做', async () => {
    // jsdom 造的 dataTransfer 不是真的 FileList（`files` 是普通数组），所以包内
    // 不碰 dataTransfer：这里钉住「包把 drop 事件原样交给宿主，路径由宿主解析」。
    const resolveDroppedFiles = vi.fn(() => []);
    const onDropFiles = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        resolveDroppedFiles={resolveDroppedFiles}
        onDropFiles={onDropFiles}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const node = screen.getByText('README.md').closest('[data-tree-key]')!;
    const event = { dataTransfer: { files: [{ path: '/abs/a.ts' }] } };
    fireEvent.drop(node, event);
    // 宿主拿到了这个 drop 事件（说明包没有自己另造一套形状）
    expect(resolveDroppedFiles).toHaveBeenCalledWith(expect.objectContaining({ type: 'drop' }));
    // 宿主返回空数组 = 「这个运行时不支持拖拽导入」→ 不上报
    expect(onDropFiles).not.toHaveBeenCalled();
  });

  it('拖拽悬停的节点被标记 data-drop-target，拖走或落下后清掉', async () => {
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        resolveDroppedFiles={() => ['/abs/a.ts']}
        onDropFiles={vi.fn()}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());

    fireEvent.dragOver(titleRow('README.md'));
    await waitFor(() => expect(titleRow('README.md').getAttribute('data-drop-target')).toBe('true'));
    // 只有悬停中的那个节点高亮
    expect(titleRow('src').hasAttribute('data-drop-target')).toBe(false);

    fireEvent.dragLeave(titleRow('README.md'));
    await waitFor(() => expect(titleRow('README.md').hasAttribute('data-drop-target')).toBe(false));
  });

  it('拖到空白处走容器级回调，拖到节点标题上只走节点级回调', async () => {
    const onDropFiles = vi.fn();
    const onDropFilesAtRoot = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        resolveDroppedFiles={() => ['/abs/a.ts']}
        onDropFiles={onDropFiles}
        onDropFilesAtRoot={onDropFilesAtRoot}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());

    // 落在树的空白处：容器级回调收到路径，节点级不参与。
    fireEvent.drop(screen.getByTestId('file-tree'), { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFilesAtRoot).toHaveBeenCalledWith(['/abs/a.ts']);
    expect(onDropFiles).not.toHaveBeenCalled();

    // 落在节点标题上：只走节点级。容器级**不会**被调用——Arco 的 title 级
    // `onDrop`（`arco-tree-node-title`，包内 `.title` 与容器 div 之间的共同祖先）
    // 无条件 `stopPropagation`，事件到不了容器。这条断言测的是**真实行为**
    // （一次拖拽只回调一次），不是恒真：Arco 那道防线一旦消失它就会红。
    //
    // 计数器归零，让「容器级一次都没被叫」这件事不受上一段的次数干扰。
    onDropFilesAtRoot.mockClear();
    const node = screen.getByText('README.md').closest('[data-tree-key]')!;
    fireEvent.drop(node, { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFiles).toHaveBeenCalledWith('README.md', ['/abs/a.ts']);
    expect(onDropFilesAtRoot).not.toHaveBeenCalled();
  });

  it('加载失败的目录也能作为拖拽落点', async () => {
    // 报错占位显示的是一个「加载失败的目录」，它仍是一个真实的目录——用户可能
    // 想把文件拖进去，而不是点「重试」。不接拖拽的话，拖上去会毫无反应。
    const onDropFiles = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree, failPaths: ['src'] })}
        roots={ROOTS}
        resolveDroppedFiles={() => ['/abs/a.ts']}
        onDropFiles={onDropFiles}
      />
    );
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy());
    fireEvent.click(screen.getByText('src'));
    const errorRow = await screen.findByTestId('tree-error-src');

    fireEvent.dragOver(errorRow);
    fireEvent.drop(errorRow, { dataTransfer: { files: [{ path: '/abs/a.ts' }] } });
    expect(onDropFiles).toHaveBeenCalledWith('src', ['/abs/a.ts']);
  });

  it('宿主解析拖拽路径时抛错，不崩溃也不上报', async () => {
    // 宿主的解析函数是这条路径上唯一由外部提供的回调，它抛了不能让它逃出事件
    // 派发（在 Electron renderer 里那是一次 Sentry 可见的 uncaught error，而
    // 用户只是拖了个文件）。包内 catch + warn，不阻断主流程。
    const onDropFiles = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={ROOTS}
        resolveDroppedFiles={() => {
          throw new Error('boom');
        }}
        onDropFiles={onDropFiles}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const node = screen.getByText('README.md').closest('[data-tree-key]')!;

    try {
      // 不抛出来（异常被包内吞掉）
      expect(() => fireEvent.drop(node, { dataTransfer: { files: [{ path: '/abs/a.ts' }] } })).not.toThrow();
      // 解析失败 = 没有可导入的路径，不上报
      expect(onDropFiles).not.toHaveBeenCalled();
      // 但留了一条 warn：完全静默的话宿主无从发现自己的回调抛了
      expect(warn).toHaveBeenCalled();
    } finally {
      // 断言失败时也要还原，否则 spy 会漏给后面的用例。
      warn.mockRestore();
    }
  });

  /**
   * 宿主传的 `labels` 覆盖树上自己的文案。
   *
   * 词条有两层来源：外层是 `FileWorkspaceLabelsProvider`（组合件那条路），
   * 内层是 `FileTree` 自己的 `labels` prop（宿主直接用树时那条路）。
   * **内层优先**。
   */
  it('labels 覆盖后树的文案用宿主的', async () => {
    const source = createMemoryDeltaSource({ tree });
    render(
      <FileWorkspaceLabelsProvider labels={{ connectionLost: 'Provider Disconnected' }}>
        <FileTree source={source} roots={[{ ref: '', name: '' }]} labels={{ connectionLost: 'Host Disconnected' }} />
      </FileWorkspaceLabelsProvider>
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 展开目录建立订阅后断线（订阅随展开建立，见上面那条用例）。
    fireEvent.click(screen.getByText('src'));
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    source.setStatus('disconnected');
    await waitFor(() => expect(screen.getByText('Host Disconnected')).toBeTruthy());
    // provider 那层被树自己的 prop 压住了，不该同时出现。
    expect(screen.queryByText('Provider Disconnected')).toBeNull();
  });

  /**
   * 选中项**这帧才进 DOM**时，要再滚一次。
   *
   * 「选中项是谁」和「这一帧 DOM 里有没有它」是两件事：宿主先把选中项设成
   * 一个还没到的节点（搜索命中 / 外部定位），节点随后才由增量推送补进来 ——
   * 选中变更那一帧滚动落空，之后没人再补（桌面就是靠
   * `[view.selected, view.treeData]` 补的）。滚动副作用因此不能只依赖选中项，
   * 还要依赖「树的内容变了」。
   *
   * 这里**故意给节点挂了右键菜单**：有菜单时标题 span 会被 Arco 的 Dropdown
   * clone 一遍（ref 由 Arco 转交），是更难的一条路 —— 它通了，没菜单的更简单
   * 的那条自然也通。
   */
  it('选中项随后才进 DOM 时会补滚一次', async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const source = createMemoryDeltaSource({ tree: { 'README.md': { kind: 'file' } } });
    try {
      render(
        <FileTree
          source={source}
          roots={ROOTS}
          selected='NEW.md'
          contextMenuItems={() => [{ key: 'x', label: '菜单项' }]}
        />
      );
      await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
      // 节点还没到：此刻没有可滚的目标
      expect(screen.queryByText('NEW.md')).toBeNull();
      // 节点随后由增量推送补进来
      source.push({ type: 'add', parent: '', node: { ref: 'NEW.md', name: 'NEW.md', kind: 'file' } });
      await waitFor(() => expect(screen.getByText('NEW.md')).toBeTruthy());
      // 滚的必须是**目标节点自己**（不是别的行）
      await waitFor(() => expect(scrolled.some((el) => (el as HTMLElement).dataset.treeKey === 'NEW.md')).toBe(true));
    } finally {
      scrollIntoView.mockRestore();
    }
  });

  /**
   * 树的内容变了 → 再滚一次。
   *
   * 内容一变，选中项可能因此**移出了视口**（比如上方插入了一行），要把它带
   * 回来。桌面就是靠 `[view.selected, view.treeData]` 补的这一下。
   */
  it('树的内容变了会再滚一次', async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    const source = createMemoryDeltaSource({ tree: { 'README.md': { kind: 'file' } } });
    try {
      render(<FileTree source={source} roots={ROOTS} selected='README.md' />);
      await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
      await waitFor(() => expect(scrolled.length).toBeGreaterThan(0));
      const before = scrolled.length;
      // 内容变了（上方多了一行）：选中项可能移出视口 → 要再滚一次
      source.push({ type: 'add', parent: '', node: { ref: 'AAA.md', name: 'AAA.md', kind: 'file' } });
      await waitFor(() => expect(screen.getByText('AAA.md')).toBeTruthy());
      await waitFor(() => expect(scrolled.length).toBeGreaterThan(before));
    } finally {
      scrollIntoView.mockRestore();
    }
  });

  it('themeVars 以行内 style 挂在根元素上', async () => {
    const { container } = render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        themeVars={{ '--fw-accent': '#7c3aed' }}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const root = container.querySelector('[data-testid="file-tree"]');
    expect((root as HTMLElement).style.getPropertyValue('--fw-accent')).toBe('#7c3aed');
  });
});

describe('FileTree 右键菜单', () => {
  it('右击节点弹出宿主给的菜单项', async () => {
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        contextMenuItems={() => [{ key: 'add-note', label: '添加到笔记' }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    expect(screen.getByText('添加到笔记')).toBeTruthy();
  });

  it('菜单项点击不触发树的 onSelect（冒泡守卫）', async () => {
    const onSelect = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        onSelect={onSelect}
        contextMenuItems={() => [{ key: 'add-note', label: '添加到笔记', onSelect: vi.fn() }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    fireEvent.click(screen.getByText('添加到笔记'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  /**
   * 禁用项**同样**不能冒泡进树的 `onSelect`。
   *
   * 这条必须钉在 FileTree 这一层，不能只钉在 `FileTreeContextMenu` 那一层：
   * Arco 的 `Menu.Item` 在 `disabled` 时**根本不调** `onClickMenuItem`
   * （`item.js` 的 `menuItemClickHandler` 里有 `if (!disabled)` 守卫），所以
   * 「把 `stopPropagation` 写在菜单级 handler 里」这个做法**对禁用项一次都不生效**。
   * 而 droplist 是 React portal，事件沿 React 组件树冒泡（与 DOM 位置无关）——
   * 真实浏览器里，点灰的菜单项会连带选中节点、连带打开预览。
   *
   * `FileTreeContextMenu` 那条「禁用项不触发 onSelect」只断言了**项级回调**，
   * 恰好是这个 bug 唯一看不见的角度。
   */
  it('禁用菜单项的点击也不触发树的 onSelect（冒泡守卫对禁用项同样成立）', async () => {
    const onSelect = vi.fn();
    const onItemSelect = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        onSelect={onSelect}
        contextMenuItems={() => [{ key: 'remove', label: '移除', disabled: true, onSelect: onItemSelect }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    const menuItem = screen.getByText('移除').closest('[role="menuitem"]') as HTMLElement;
    // 前置条件：这一项真的是禁用态（否则用例测的就不是禁用路径了）
    expect(menuItem.className).toContain('arco-dropdown-menu-disabled');
    fireEvent.click(menuItem);
    expect(onSelect).not.toHaveBeenCalled();
    // 禁用项的业务回调本来也不该跑
    expect(onItemSelect).not.toHaveBeenCalled();
  });

  it('宿主的项级回调真的被调用（接线正确）', async () => {
    const onItemSelect = vi.fn();
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        contextMenuItems={() => [{ key: 'add-note', label: '添加到笔记', onSelect: onItemSelect }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    fireEvent.click(screen.getByText('添加到笔记'));
    // 接线正确性：项级回调必须**恰好一次**（不是 0 次，也不是 2 次）
    expect(onItemSelect).toHaveBeenCalledTimes(1);
  });

  it('按节点求值：不同节点的菜单项不同', async () => {
    render(
      <FileTree
        source={createMemorySource({ tree })}
        roots={[{ ref: '', name: '' }]}
        contextMenuItems={(node) => [{ key: 'x', label: `菜单-${node.name}` }]}
      />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    expect(screen.getByText('菜单-README.md')).toBeTruthy();
  });

  it('没有菜单项时不弹出菜单', async () => {
    render(
      <FileTree source={createMemorySource({ tree })} roots={[{ ref: '', name: '' }]} contextMenuItems={() => []} />
    );
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    fireEvent.contextMenu(screen.getByText('README.md'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('状态持久化与外部 store', () => {
  it('展开目录后状态存进宿主的持久化通道', async () => {
    const saved: { expanded: string[]; selected: string | null }[] = [];
    const stateAdapter = {
      load: () => null,
      save: (state: { expanded: string[]; selected: string | null }) => {
        saved.push({ expanded: [...state.expanded], selected: state.selected });
      },
    };
    render(<FileTree source={createMemorySource({ tree })} roots={ROOTS} stateAdapter={stateAdapter} />);
    await waitFor(() => expect(screen.getByText('src')).toBeTruthy());
    fireEvent.click(screen.getByText('src'));
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    // 存的必须是**变化之后**的展开态（含刚展开的 src），不是变化前的旧快照
    expect(saved.at(-1)?.expanded).toContain('src');
  });

  it('宿主的通道恢复出来的选中态会体现在树上', async () => {
    const stateAdapter = {
      load: () => ({ expanded: [], selected: 'README.md' }),
      save: () => {},
    };
    render(<FileTree source={createMemorySource({ tree })} roots={ROOTS} stateAdapter={stateAdapter} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    const row = screen.getByText('README.md').closest('.arco-tree-node') as HTMLElement;
    expect(row.className).toContain('arco-tree-node-selected');
  });

  it('宿主注入 store 时，组件不重建它（remount 后状态不丢）', async () => {
    const source = createMemorySource({ tree });
    // 宿主自建的 store：生命周期由宿主掌握（init 与展开根都是宿主做的）。
    const store = createTreeStore(source, { roots: ROOTS });
    await store.init(ROOTS);
    // 注入的 store 由宿主负责 init 与展开根（包不替它做，否则「闪一下」还在）。
    await store.expand('');
    await store.expand('src');
    store.select('README.md');

    const first = render(<FileTree source={source} roots={ROOTS} store={store} />);
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    const row = screen.getByText('README.md').closest('.arco-tree-node') as HTMLElement;
    expect(row.className).toContain('arco-tree-node-selected');
    first.unmount();

    // 重新挂载：注入的 store 还是同一个，状态原样还在（树不闪）。
    render(<FileTree source={source} roots={ROOTS} store={store} />);
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    const row2 = screen.getByText('README.md').closest('.arco-tree-node') as HTMLElement;
    expect(row2.className).toContain('arco-tree-node-selected');
  });

  it('注入 store 时组件不替它 init（根不会被重复拉取）', async () => {
    const listChildren = vi.fn(async (ref: string) =>
      ref === ''
        ? [{ ref: 'README.md', name: 'README.md', kind: 'file' as const }]
        : [{ ref: 'src/index.ts', name: 'index.ts', kind: 'file' as const }]
    );
    const source = { listChildren, reveal: async () => [] };
    const store = createTreeStore(source, { roots: ROOTS });
    // 注入的 store 由宿主负责 init 与展开根（包不替它做，否则「闪一下」还在）。
    await store.init(ROOTS);
    await store.expand('');
    const before = listChildren.mock.calls.length;

    render(<FileTree source={source} roots={ROOTS} store={store} />);
    await waitFor(() => expect(screen.getByText('README.md')).toBeTruthy());
    // 挂载组件又发起了一次根加载 = 包替宿主重建了状态（「闪一下」的根源）
    expect(listChildren.mock.calls.length).toBe(before);
  });

  it('注入 store 时组件卸载不解订它的订阅（生命周期归宿主）', async () => {
    const source = createMemoryDeltaSource({ tree });
    const store = createTreeStore(source, { roots: ROOTS });
    await store.init(ROOTS);
    // 注入的 store 由宿主负责 init 与展开——组件不会替它做这两件事。
    await store.expand('');
    await store.expand('src');

    const view = render(<FileTree source={source} roots={ROOTS} store={store} />);
    await waitFor(() => expect(screen.getByText('index.ts')).toBeTruthy());
    view.unmount();

    // 解订是宿主的职责：组件卸载就把订阅撤掉的话，store 活过组件也没意义了。
    // 用一条增量验证订阅还在。
    source.push({ type: 'add', parent: '', node: { ref: 'NEW.md', name: 'NEW.md', kind: 'file' } });
    expect(
      store
        .getView()
        .snapshot.children.get('')
        ?.map((n) => n.name)
    ).toContain('NEW.md');
  });

  it('根的显示名变化时只换根的壳，不重载整棵树', async () => {
    const source = createMemorySource({ tree });
    const listChildren = vi.spyOn(source, 'listChildren');
    const { rerender } = render(<FileTree source={source} roots={[{ ref: '', name: '旧名' }]} />);
    await waitFor(() => expect(screen.getByText('旧名')).toBeTruthy());
    expect(screen.getByText('README.md')).toBeTruthy();
    const callsAfterInit = listChildren.mock.calls.length;

    // 根的**身份集合**没变（还是同一个根），只有显示名变了 → 不该重建树。
    rerender(<FileTree source={source} roots={[{ ref: '', name: '新名' }]} />);
    await waitFor(() => expect(screen.getByText('新名')).toBeTruthy());
    expect(screen.queryByText('旧名')).toBeNull();
    // 子节点还在（树没被重载），也没有再发一次 listChildren。
    expect(screen.getByText('README.md')).toBeTruthy();
    expect(listChildren.mock.calls.length).toBe(callsAfterInit);
  });

  it('根的可达状态变化时更新置灰标记', async () => {
    const source = createMemorySource({ tree });
    const { rerender } = render(<FileTree source={source} roots={[{ ref: '', name: '根' }]} />);
    await waitFor(() => expect(screen.getByText('根')).toBeTruthy());
    expect(titleRow('根').getAttribute('data-unavailable')).toBeNull();

    rerender(<FileTree source={source} roots={[{ ref: '', name: '根', meta: { unavailable: true } }]} />);
    await waitFor(() => expect(titleRow('根').getAttribute('data-unavailable')).toBe('true'));
  });
});
