/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FilePreviewAdapter, FileTreeSource, FileTreeStateAdapter, FileViewerRegistry } from '../../core/ports';
import type { FileSearchHit, FileTreeNode, FileTreeMenuItem, FileTreeRoot, SaveOutcome } from '../../core/types';
import type { TreeStore } from '../../store/treeStore';
import { FileWorkspaceLabelsProvider, type FileWorkspaceLabels } from '../../i18n/useLabels';
import { themeToStyle, type FileWorkspaceTheme } from '../../theme';
import { FilePreviewPanel } from '../FilePreviewPanel/FilePreviewPanel';
import { FileTree, type FileTreeHandle } from '../FileTree/FileTree';
import { FileTreeSearch } from '../FileTreeSearch/FileTreeSearch';
import styles from './FileWorkspace.module.css';

/** 树栏宽度的下限/上限（百分比）。 */
const MIN_TREE_WIDTH = 20;
const MAX_TREE_WIDTH = 80;

export type FileWorkspaceProps<NodeRef = unknown> = {
  source: FileTreeSource<NodeRef>;
  preview: FilePreviewAdapter<NodeRef>;
  /** 根节点。`name` 是显示名；`meta` 携带宿主元数据（置灰、状态图标等）。 */
  roots: FileTreeRoot<NodeRef>[];
  /** 宿主注入的 viewer */
  viewers?: FileViewerRegistry<NodeRef>;
  /**
   * markdown 里的相对图片/链接地址 → 可加载的 URL，透传给预览面板。
   *
   * 宿主知道资源该从哪儿取（桌面对 `ChatFileRef` 做解析）。不传则 markdown 里的
   * 相对地址原样使用，多半加载不出来。契约同 `FilePreviewPanelProps.resolveAssetUrl`。
   */
  resolveAssetUrl?: (src: string) => string | undefined;
  /**
   * 主题变量（覆盖包内默认值），以行内 style 挂在工作区根元素上。
   *
   * 刻意**不叫 `theme`**：viewer 那侧的 `colorScheme` 才是明暗，命名混了
   * 迟早会传错。
   */
  themeVars?: FileWorkspaceTheme;
  /** 当前配色方案。宿主知道自己是浅色还是深色，透传给 viewer 做代码高亮。 */
  colorScheme?: 'light' | 'dark';
  /** 词条覆盖 */
  labels?: Partial<FileWorkspaceLabels>;
  /**
   * 保存回调：宿主接管保存。
   *
   * 传了它，工具栏的保存按钮就由宿主执行（面板不再调 `preview.save`）。
   * **宿主必须回传结果**：回传 `{ kind: 'ok' }` 时面板清掉 tab 上的脏点；
   * 回传 `{ kind: 'conflict' }` / `{ kind: 'failed' }` 时显示冲突/失败提示。
   *
   * 参数里的 `content` 是面板里的当前内容（用户在 viewer 里改过的），`ref`
   * 是节点的原始引用——宿主据此决定写到哪里。
   */
  onSave?: (id: string, content: string, ref: NodeRef) => Promise<SaveOutcome> | SaveOutcome;
  /** 树占宽百分比（默认 30） */
  defaultTreeWidth?: number;
  /**
   * 树节点右键菜单项，透传给树。
   *
   * 语义（整行右击弹出、空数组 = 不弹、包负责冒泡守卫与紧凑样式）见
   * `FileTreeProps.contextMenuItems`。包不认识「重命名 / 删除」这类业务语义，
   * 全部菜单项由宿主按节点给出。
   */
  contextMenuItems?: (node: FileTreeNode<NodeRef>) => FileTreeMenuItem[];
  /**
   * 从拖拽事件解析出文件路径（如 Electron 的 `File.path`），透传给树。
   *
   * 浏览器里 `File.path` 恒为空——拖拽导入是 Electron-only 的能力，包内**不做
   * 平台判断**：宿主在不支持的运行时应返回空数组表示「不支持」，包拿到空数组
   * 就什么也不做（连 `onDropFiles` 都不调）。
   */
  resolveDroppedFiles?: (e: React.DragEvent) => string[];
  /**
   * 拖到某个节点上时触发，透传给树。文件该落到哪儿由宿主决定（目录节点通常收进
   * 自己，文件节点通常收进父目录）—— 包只给出被拖到的节点，不做路径运算。
   */
  onDropFiles?: (target: NodeRef, paths: string[]) => void;
  /** 拖到树的空白处（没有落在任何节点标题上），透传给树。 */
  onDropFilesAtRoot?: (paths: string[]) => void;
  /**
   * 文件类型图标解析器，透传给树。
   *
   * 第二个参数带节点的**展开态**（文件夹图标分「合上 / 展开」两张）。契约同
   * `FileTree` 的同名 prop。
   */
  fileIconResolver?: (node: FileTreeNode<NodeRef>, ctx: { expanded: boolean }) => React.ReactNode;
  /**
   * 搜索框的**受控值**，透传给 `FileTreeSearch` 的 `value`。
   *
   * 给了它，搜索框里的文字由宿主决定；不给则搜索框自持输入值（现状）。
   *
   * **用途**：点中搜索命中后要清空搜索框（否则结果列表一直盖着已定位的树）。
   * 自持模式没有这条通路——组合件路径下宿主若没有这个 prop，就**没有任何办法**
   * 清空搜索框。
   *
   * 给了它就得配上 `onSearchValueChange`：受控模式下搜索框不自己改值，宿主
   * 得靠这个回调把用户输入写回来。
   */
  searchValue?: string;
  /**
   * 搜索框的输入变化回调（受控模式），透传给 `FileTreeSearch` 的
   * `onValueChange`。
   *
   * 典型用法：宿主在这里 `setSearchValue(next)`，并在命中被点中后把它清成
   * `''`。
   */
  onSearchValueChange?: (value: string) => void;
  /**
   * 搜索命中被点中时的回调（可选）。
   *
   * 组合件自己已经做了「定位到树上 + 打开预览」，这个回调是**追加**的：宿主在
   * 这里清空搜索框（把 `searchValue` 置成 `''`）或做别的收尾。
   *
   * 契约同 `FileTreeSearch` 的 `onPick`：可以返回 promise，**包不接住它**
   * ——它是 fire-and-forget，reject 会变成 unhandled rejection。
   */
  onPick?: (hit: FileSearchHit<NodeRef>) => void | Promise<void>;
  /**
   * 节点身份 → 字符串 id。
   *
   * 默认 `String(ref)`，**对对象型身份是错的**（`[object Object]`）——树的
   * React key 与预览 tab 的 id 都坍缩成一个。宿主用对象型 ref 时**必须**传
   * 自己的 id 函数；包内会把它透传给树、搜索与预览面板三处。
   */
  idOf?: (ref: NodeRef) => string;
  /**
   * 展开态 / 选中态的持久化通道，透传给树。
   *
   * 宿主决定存哪（localStorage / 服务端）；不传则纯内存态，组件 remount 后
   * 展开态丢失。契约见 `FileTreeStateAdapter`，**记录必须按作用域分 key**
   * （单 key 会让多个项目互相覆盖）。
   *
   * **恢复出来的选中态只会高亮树上的节点，不会打开预览面板**：组合件的预览
   * 由组件自己的 state 驱动，`stateAdapter` 恢复的是 store 那条轨道。要让预览
   * 跟着恢复，宿主自己在恢复后打开对应文件。
   */
  stateAdapter?: FileTreeStateAdapter<NodeRef>;
  /**
   * 外部树 store，透传给树。宿主自建并持有，包只借用。
   *
   * 用于让树的状态活过组件（宿主切会话时组件 remount，默认路径下 store 重建
   * → 树重载一遍 → 看起来「闪一下」）。
   *
   * **生命周期归宿主**：包不替它 `init`、不自动展开根、卸载时也不 `dispose`。
   * 注入后包也不会因为 `source` 变化而重建它——要换数据源就换 store 实例。
   * 语义细节见 `FileTreeProps.store`。
   */
  store?: TreeStore<NodeRef>;
  className?: string;
};

/**
 * 组合件：左侧文件树（含搜索框）+ 右侧预览面板，中间是可拖拽的分栏。
 *
 * 组装关系：树与预览各自持有自己的 store（`FileTree` / `FilePreviewPanel` 内部
 * 创建），组合件只负责**把选中的节点喂给预览**。因此：
 * - 选中目录不会去预览（目录不是文件，`preview.read` 会失败）；
 * - 搜索命中点开时同样只喂给预览面板。
 */
export const FileWorkspace = <NodeRef,>({
  source,
  preview,
  roots,
  viewers,
  resolveAssetUrl,
  themeVars,
  colorScheme,
  labels,
  onSave,
  defaultTreeWidth = 30,
  contextMenuItems,
  resolveDroppedFiles,
  onDropFiles,
  onDropFilesAtRoot,
  fileIconResolver,
  searchValue,
  onSearchValueChange,
  onPick,
  idOf,
  stateAdapter,
  store,
  className,
}: FileWorkspaceProps<NodeRef>) => {
  const [treeWidth, setTreeWidth] = useState(defaultTreeWidth);
  /** 树上当前选中的节点（目录或文件都有） */
  const [selected, setSelected] = useState<NodeRef | undefined>(undefined);
  /** 交给预览面板的文件。目录不进来。 */
  const [previewRef, setPreviewRef] = useState<NodeRef | undefined>(undefined);
  /**
   * 「打开」请求的序号。
   *
   * 用户关掉某个 tab 后再点树上同一个文件，`previewRef` 的值**根本没变**，
   * React 不会重跑 `FilePreviewPanel` 里的打开副作用——面板毫无反应。
   * 每次选中文件都自增这个序号，让面板重新执行一次 `open`（对已打开的
   * tab 是幂等的，不会重读内容）。
   */
  const [openSeq, setOpenSeq] = useState(0);
  const [hits, setHits] = useState<FileSearchHit<NodeRef>[]>([]);
  const [searching, setSearching] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<FileTreeHandle<NodeRef>>(null);
  const dragging = useRef(false);

  const handleSearch = useCallback(
    (next: string) => {
      const query = next.trim();
      if (!query) {
        setHits([]);
        setSearching(false);
        return;
      }
      const search = source.search;
      // 宿主没实现 search 时搜索框根本不渲染，这里的判断只是兜底。
      if (!search) return;
      setSearching(true);
      // search 收的是 ref 列表，不是根描述对象。
      void search(
        query,
        roots.map((root) => root.ref)
      )
        .then((result) => {
          setHits(result ?? []);
        })
        .catch(() => {
          // 搜索失败按「无命中」处理，不把异常抛给宿主。
          setHits([]);
        })
        .finally(() => {
          setSearching(false);
        });
    },
    [source, roots]
  );

  const handleSelect = useCallback((ref: NodeRef, node: FileTreeNode<NodeRef>) => {
    setSelected(ref);
    if (node.kind === 'file') {
      setPreviewRef(ref);
      // 自增序号：让预览面板把「再打开一次」当成新动作，tab 已关掉时能重开。
      setOpenSeq((seq) => seq + 1);
    }
  }, []);

  /**
   * 点中搜索命中：先定位再打开。
   *
   * 只 `setPreviewRef` 的话，命中项可能在树的**收起目录**里——预览打开了，
   * 树上却看不见它在哪。所以先 `reveal`（展开祖先链 + 选中），再喂预览。
   *
   * `reveal` 依赖宿主的 `source.reveal` 给出祖先链，它**会抛**（宿主拿不到层级、
   * 或后端报错）。抛了就不定位，但**预览照常打开**：定位失败是树这一侧的事，
   * 拿它否掉预览只会让用户点个命中反而什么都看不到。
   *
   * 异常在这里**吞掉**，不往 `FileTreeSearch` 的点击处冒——那里是 fire-and-forget
   * 的 `onPick`，没人接 promise，冒出去就是一条 unhandled rejection。只留一条
   * `console.warn`：完全静默的话，宿主后端的定位失败在联调期无从发现。
   *
   * **已知取舍**：`handlePick` 是 async，用户快速连点两个不同命中时，先点的那个
   * `reveal` 更慢就会让预览状态后落地（last-write-wins 被顺序颠倒）。不做取消：
   * `reveal` 通常很快，为此引入请求序号会让这条简单路径复杂化。
   */
  const handlePick = useCallback(
    async (hit: FileSearchHit<NodeRef>) => {
      try {
        await treeRef.current?.reveal(hit.ref);
      } catch (error) {
        // 定位失败不阻断打开：预览照样打开，树停在原处。
        console.warn('[file-workspace] 定位搜索命中失败，树未展开到该节点', error);
      }
      setSelected(hit.ref);
      setPreviewRef(hit.ref);
      setOpenSeq((seq) => seq + 1);
      // 宿主的收尾（如清空搜索框）：**不 await**——契约同 `FileTreeSearch` 的
      // `onPick`，包不接住宿主返回的 promise（宿主自己保证不抛）。
      void onPick?.(hit);
    },
    [onPick]
  );

  const onPointerMove = useCallback((e: PointerEvent) => {
    if (!dragging.current) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width === 0) return;
    const percent = ((e.clientX - rect.left) / rect.width) * 100;
    setTreeWidth(Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, percent)));
  }, []);

  const stopDragging = useCallback(() => {
    dragging.current = false;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', stopDragging);
  }, [onPointerMove]);

  const startDragging = useCallback(() => {
    dragging.current = true;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopDragging);
  }, [onPointerMove, stopDragging]);

  // 拖拽中途组件被卸载：全局监听必须撤掉，否则回调会打到已卸载的组件上。
  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopDragging);
    };
  }, [onPointerMove, stopDragging]);

  const style = useMemo(() => themeToStyle(themeVars), [themeVars]);

  return (
    <FileWorkspaceLabelsProvider labels={labels}>
      <div
        ref={containerRef}
        className={[styles.root, className].filter(Boolean).join(' ')}
        style={style as React.CSSProperties}
      >
        <div className={styles.tree} style={{ width: `${treeWidth}%` }}>
          {source.search && (
            <FileTreeSearch
              onSearch={handleSearch}
              searching={searching}
              hits={hits}
              onPick={handlePick}
              idOf={idOf}
              // 受控的搜索值：宿主给了 `searchValue` 就能在点中命中后清空搜索框
              // （自持模式没有这条通路）。契约同 `FileTreeSearch` 的同名 prop。
              value={searchValue}
              onValueChange={onSearchValueChange}
            />
          )}
          <FileTree
            ref={treeRef}
            source={source}
            roots={roots}
            selected={selected}
            onSelect={handleSelect}
            contextMenuItems={contextMenuItems}
            resolveDroppedFiles={resolveDroppedFiles}
            onDropFiles={onDropFiles}
            onDropFilesAtRoot={onDropFilesAtRoot}
            fileIconResolver={fileIconResolver}
            idOf={idOf}
            stateAdapter={stateAdapter}
            store={store}
            themeVars={themeVars}
            labels={labels}
          />
        </div>
        <div
          className={styles.handle}
          role='separator'
          aria-orientation='vertical'
          onPointerDown={startDragging}
          data-testid='file-workspace-handle'
        />
        <div className={styles.preview}>
          <FilePreviewPanel
            adapter={preview}
            fileRef={previewRef}
            openSeq={openSeq}
            viewers={viewers}
            resolveAssetUrl={resolveAssetUrl}
            colorScheme={colorScheme}
            onSave={onSave}
            idOf={idOf}
          />
        </div>
      </div>
    </FileWorkspaceLabelsProvider>
  );
};
