# @badouwork/file-workspace

文件树 + 预览面板的通用 React 组件包。**数据由宿主注入**，包内不碰任何后端、不读本地文件系统、不发网络请求。

包内提供：

- `FileWorkspace`——组合件：左侧文件树 + 搜索框，右侧预览面板，中间可拖拽分栏。
- `FileTree` / `FileTreeSearch` / `FilePreviewPanel` / `FilePreviewTabs` / `FilePreviewToolbar` / `FileStateMessage`——可单独使用的单组件。
- `FileTreeContextMenu`——右键菜单容器。包内**唯一**碰 Arco Menu 的地方；宿主自建树时可以直接用它，不必自己写 Dropdown。
- 内置 viewer：`MarkdownViewer`、`CodeViewer`、`DiffViewer`、`ImageViewer`。
- `createMemorySource` / `createMemoryDeltaSource`——内存数据源，既是测试夹具也是下面的上手范例。

## 安装

```bash
npm install @badouwork/file-workspace
```

peer 依赖（由宿主提供，包内不打包）：

| 依赖                     | 版本范围               |
| ------------------------ | ---------------------- |
| `react`                  | `^18.0.0 \|\| ^19.0.0` |
| `react-dom`              | `^18.0.0 \|\| ^19.0.0` |
| `@arco-design/web-react` | `^2.66.1`              |
| `@icon-park/react`       | `^1.4.2`               |

## 接入前必读：三条契约

这三条是消费者最常踩的坑，前两条**没有任何报错**——样式看起来「全丢了」，但控制台干干净净。

### 1. 必须显式 `import '@badouwork/file-workspace/styles.css'`

包的样式在构建时被抽成独立文件（`dist/styles.css`），**JS 产物不再 import 它**。因此必须自己引一次：

```tsx
import '@badouwork/file-workspace/styles.css';
```

不引的后果：包内所有 `var(--fw-*)` 变成 `invalid at computed-value time`，背景透明、文字颜色退化、边框消失——**但不抛任何错**，很容易被误判成「组件没渲染」。

这一行放在应用入口（`main.tsx` / `App.tsx`）即可，位置不限。

### 2. 宿主的覆盖样式表必须晚于包样式表载入

包用 `:root` 提供浅色默认值，宿主如果也在 `:root` 写同名变量，两者**特异度相同**（都是 `:root`），只能靠源码顺序决胜。宿主先载入 → 被包盖掉。

```tsx
// main.tsx —— 包样式先载入
import '@badouwork/file-workspace/styles.css';
import './my-theme.css'; // 宿主覆盖，必须在包样式之后
```

想与载入顺序无关，就用 `themeVars` prop（行内样式，优先级高于任何 `:root` 规则）：

```tsx
<FileWorkspace
  source={source}
  preview={preview}
  roots={[{ ref: '', name: '项目' }]}
  themeVars={{ '--fw-accent': '#7c3aed' }}
/>
```

### 3. 改浅色值必须成对提供深色值

包把浅色默认值写在 `:root`、深色默认值写在 `[data-theme='dark'], .dark`：

- `data-theme='dark'` 挂在 `<html>` 上时（与 `:root` 同一个元素）：两条规则**特异度相同**（都是 0,1,0），深色值生效只因为它写在同一条样式表的**后面**。
- `data-theme='dark'` 挂在应用的外层容器上时：那条声明在**继承链上更近**，容器子树里的变量一律以它为准。

两种情况下结论一样：**宿主若在更晚载入的样式表里只改 `:root`，那条声明在源码顺序上比包内的深色规则还靠后，深色模式下也会被它盖掉**——表现为「只改了一半」。要改就成对改：

```css
:root {
  --fw-accent: #7c3aed;
}

[data-theme='dark'],
.dark {
  --fw-accent: #a78bfa;
}
```

（想彻底绕开源码顺序，用 `themeVars` prop——行内样式优先级高于任何 `:root` 规则。）

## 一分钟上手

下面这份代码**可以直接复制即跑**，不依赖任何后端：

```tsx
import { useMemo } from 'react';
import {
  FileWorkspace,
  createMemorySource,
  type FilePreviewAdapter,
  type FileTreeSource,
  type MemoryTree,
} from '@badouwork/file-workspace';
import '@badouwork/file-workspace/styles.css';

const tree: MemoryTree = {
  'README.md': { kind: 'file', content: '# 标题\n\n正文' },
  src: { kind: 'dir' },
  'src/index.ts': { kind: 'file', content: 'export const a = 1;\n' },
};

export default function App() {
  // source / preview 必须是稳定引用，见下文「已知限制」。
  const source = useMemo<FileTreeSource<string>>(() => createMemorySource({ tree }), []);

  const preview = useMemo<FilePreviewAdapter<string>>(
    () => ({
      read: async (ref) => {
        const entry = tree[ref];
        if (!entry || entry.kind !== 'file') {
          return { content: '', contentType: 'unsupported', metadata: { missingFile: true } };
        }
        return {
          content: entry.content ?? '',
          contentType: ref.endsWith('.md') ? 'markdown' : 'code',
          metadata: { fileName: ref.split('/').pop() },
        };
      },
      save: async () => ({ kind: 'ok' }),
    }),
    []
  );

  return <FileWorkspace source={source} preview={preview} roots={[{ ref: '', name: '项目' }]} />;
}
```

自己实现数据源时，把 `createMemorySource` 换成自己的实现即可，其余代码不用动：

```tsx
import type { FilePreviewAdapter, FileTreeSource } from '@badouwork/file-workspace';

const source: FileTreeSource<string> = {
  listChildren: async (dir) => {
    const res = await fetch(`/api/tree?dir=${encodeURIComponent(dir)}`);
    return (await res.json()) as { ref: string; name: string; kind: 'dir' | 'file' }[];
  },
  reveal: async (ref) => {
    const res = await fetch(`/api/tree/ancestors?ref=${encodeURIComponent(ref)}`);
    return (await res.json()) as string[];
  },
};

const preview: FilePreviewAdapter<string> = {
  read: async (ref) => {
    const res = await fetch(`/api/file/${encodeURIComponent(ref)}`);
    const data = (await res.json()) as { content: string; contentType: 'markdown' | 'code' };
    return { content: data.content, contentType: data.contentType, metadata: { fileName: ref } };
  },
  save: async (ref, content) => {
    const res = await fetch(`/api/file/${encodeURIComponent(ref)}`, { method: 'PUT', body: content });
    if (res.status === 409) return { kind: 'conflict' };
    if (!res.ok) return { kind: 'failed', detail: `HTTP ${res.status}` };
    return { kind: 'ok' };
  },
};
```

## 核心概念

### `FileTreeSource`：树的数据从哪来

```ts
type FileTreeSource<NodeRef = unknown> = {
  /** 取某个目录的直接子节点。抛错时该目录显示错误占位，其余树不受影响。 */
  listChildren(ref: NodeRef): Promise<FileTreeNode<NodeRef>[]>;
  /** 订阅**一个目录**的增量推送，返回解订函数。不实现则树退化为「手动刷新」。 */
  watch?(ref: NodeRef, handlers: FileTreeWatchHandlers<NodeRef>): () => void;
  /** 返回某节点的祖先链（根在前，不含节点自身）。包内据此展开目录并选中目标。 */
  reveal(ref: NodeRef): Promise<NodeRef[]>;
  /** 按文件名搜索。不实现则包内不渲染搜索框。 */
  search?(query: string, roots: NodeRef[]): Promise<FileSearchHit<NodeRef>[]>;
  /** 目录改名后的后代身份迁移规则。不实现时改名只换节点名、不迁移子树身份。 */
  renameRef?(oldRef: NodeRef, newRef: NodeRef): (ref: NodeRef) => NodeRef;
  /** 某个 ref 的子树（含自身）里有哪些 ref。不实现时删除只沿已加载路径级联。 */
  subtreeRefsOf?(ref: NodeRef): NodeRef[];
};
```

- `listChildren` **必选**。
- `watch` / `search` / `renameRef` / `subtreeRefsOf` **可选**：不实现 `watch` 时树不再接收增量推送；不实现 `search` 时树上方**不渲染搜索框**（`FileWorkspace` 会据此决定是否渲染 `FileTreeSearch`）；不实现 `renameRef` 时目录改名不会迁移子树的已加载数据与展开态；不实现 `subtreeRefsOf` 时删除只沿已加载路径级联。
- `reveal` **必选**：包内不认识 `NodeRef`，无法自己推断层级，必须由宿主给出祖先链。
- `NodeRef` 对包内是不透明的身份标识，包只透传、不解释其结构。

**`watch` 是按目录订阅的**：包在目录**展开**时调它、**折叠**时退订，订阅集合等于「用户展开着的目录」而不是整棵树。宿主后端若按目录订阅（桌面就是 `fs/subscribe { targets }`），这个形状能直接映射。`init` 本身**不建立任何订阅**——订阅只随展开发生。

（与桌面 `explorerStore` 的一处差异：桌面折叠一个目录时会把**它子目录**的订阅也一并撤掉，因为那些目录已不可见。本包只退订被折叠的那一个，子目录的订阅保留到它自己被折叠为止——数据因此始终是新的，代价是后端会继续推送隐藏目录的增量。）

**订阅与加载的时序**：包在展开一个目录时**先订阅、后加载**。包能保证的只有「订阅先于 `listChildren` 请求发出」这一条——订阅建立之后到达的增量都能通过推送送到包。反过来（先加载、后订阅）会确定地丢一段：订阅建立之前的变更既没被推送送到，也不确定在不在服务端的快照里。

注意这**不等于**窗口内的增量会被应用：订阅建立与 `listChildren` 返回之间到达的增量送到了包，但此刻该目录的 children 还没加载、落点还不存在，`add`/`rename` 增量会被忽略（随后 `listChildren` 的结果整体覆盖该目录），`remove` 增量则会执行级联清理。

另一侧的空窗在 `init` 完成到消费方首次 `expand` 之间：根级增量在那段里收不到——这是「订阅只随展开建立」的必然结果（根由消费方决定是否展开）。**但重新展开会补上**：包在**每次** `expand` 时都会重新调一次 `listChildren`（不管这个目录之前加载过没有），折叠期间到达的增量因此会在下次展开时被整体刷新回来——与桌面「每次订阅都下发全量快照」的语义一致。代价是每次展开一次 `listChildren` 请求。

**重连后包不会自动重拉**：`onStatus` 只是连接级信号，包据此在树顶部显示「已断开，正在重连」，**不重发订阅、不重拉数据**——断线不是数据丢失。宿主要自己处理两件事，两者的分工是：

| 要做的事             | 谁负责                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **重新声明增量订阅** | **宿主**。包只在展开时调一次 `watch`，之后不会重调——宿主的 `watch` 实现要自己在连接恢复后重新声明它那一批订阅       |
| **重新取一份数据**   | **宿主调 `FileTreeHandle.reload`**（见下）：重新拉一次该目录的内容并整体替换旧的 children，不改变展开态、不重复订阅 |

包不替宿主重发订阅：订阅的「身份」只有宿主知道（包内不认识 `NodeRef`），包只能转调一次 `watch`。

**增量的几条语义**（包内已经处理好，宿主照实推即可）：

- `remove` 会**级联清理子树**：子树里已加载的 `children` 记录、展开态、选中态、以及那个目录的订阅一起清掉。两处边界要说清：
  - **根的列表项不会被清**——根由宿主的 `roots` prop 管理，宿主自己移除它。根**下面的数据**仍会被级联清掉（那些是普通的子树记录）。
  - **级联只沿已加载的路径走**——中间某个目录自己没加载过时，从它出发遍历不到更深处已加载的数据，那些记录会残留。**宿主可实现 `subtreeRefsOf` 覆盖该边界**（见下）。
- `rename` 增量**必须带 `newRef`**（改名后的新身份，由宿主按「旧 ref + 新名」算出）：包内无法从 `name` 反推新 ref。带了 `newRef` 且实现了 `renameRef` 时，包会把子树的旧身份整体迁到新身份（`children` 键与节点对象上的 `ref`、展开态、选中态、`modified` 标记），表现为「子目录仍然展开着」；不实现 `renameRef` 就只换节点名，子目录看起来像收起了。
  - **对象型 ref 同样改名生效**：包在父节点的 `children` 列表里按 **id**（`idOf`）找那个节点、并把它自己的实例喂给改名与身份迁移两步——增量里推来的 ref 是宿主新建的副本，按引用比会落空。宿主用对象型身份（如 `{ pe_id, relative_path }`）时**必须**传 `idOf`，否则包只能按引用比、改名会静默落空。
- **目录订阅会真正切到新身份**：改名子树里每个**已订阅**的目录，包会退订旧目标、并按新 ref 重新调 `watch`。按路径订阅的后端（桌面就是 `fs/subscribe { targets }`）在目录改名后旧路径的订阅已失效，不重新订阅的话改名后的子树收不到增量、树会陈旧。折叠着的目录本来就没订阅，不会因为改名被订上。

**`renameRef` 的契约**：返回的函数作用在**该目录子树内**的 ref 上时返回改名后的新身份，作用在子树外的 ref 上时**必须原样返回**。「哪些 ref 属于子树」由宿主判定——包内不认识 `NodeRef` 的结构，用字符串前缀去猜对对象型 ref 会误伤整棵树。照契约实现的宿主函数可以很朴素：

```ts
// 路径型 ref 的典型实现
renameRef: (oldRef, newRef) => (ref) => {
  if (ref === oldRef) return newRef;
  if (!ref.startsWith(`${oldRef}/`)) return ref; // 子树外：原样返回
  return `${newRef}${ref.slice(oldRef.length)}`;
};
```

**`subtreeRefsOf` 的契约**：给定一个 ref，返回**它整棵子树**（含自身）里有哪些 ref。包在收到 `remove` 增量时用它**扩大**级联清理的范围——包内沿已加载路径算出的子树与宿主给的集合**取并集**，两边清掉的东西一样多。

- **为什么需要它**：包内只能沿「已加载的 `children`」遍历 —— 中间某个目录自己没加载过时，从它出发走不到更深处已加载的记录，那些残留（展开标记、订阅、`children` 记录）就清不掉。而层级关系只有宿主知道（`NodeRef` 对包内是不透明的），与 `renameRef` 同一个约束。
- **典型实现**与 `renameRef` 一样朴素（路径型 ref）：

```ts
// 路径型 ref 的典型实现：列出该目录下的全部后代
subtreeRefsOf: (ref) => allPaths.filter((p) => p === ref || p.startsWith(`${ref}/`));
```

- **入参原样传入**：包把增量里的 ref 直接交给宿主，不替它改身份（宿主自己的查找一定认得）。返回的 ref 会被包按 id 归一后再用于清理，因此宿主不必返回与树里同一个实例。
- **不影响 `rename`**：`renameRef` 管的是「改名后子树迁到新身份」，`subtreeRefsOf` 管的是「删除时子树清干净」——方向相反、互不冲突。

#### 信任边界：包**不校验**宿主给的集合

**你列什么，包就清什么。** 返回的集合被**原样**当成「必须清掉」，包内没有交集校验、
没有前缀校验、也没有任何「这个 ref 真的是后代吗」的判断——包内不认识 `NodeRef` 的
结构，无从判断（用字符串前缀去猜对对象型 ref 会误伤整棵树）。

**实测后果**：宿主谓词把兄弟目录 `keep` 也算进 `d` 的子树时，推一条
`{ type: 'remove', ref: 'd' }` 之后——

| 现象                    | 结果                                               |
| ----------------------- | -------------------------------------------------- |
| `keep` 的 children 记录 | 被删（`snapshot.children` 里那条没了）             |
| `keep` 的展开态         | 被删（且顺带退订）                                 |
| `keep` 本身             | **从根的 children 列表里被摘掉**（它从树上消失了） |

也就是说：**删一个目录，可能顺手把一个健康的兄弟目录从树上抹掉**，展开态与订阅一起没。
包内自己算的那一半（沿已加载路径遍历）**永远不会碰到兄弟**——这个风险完全来自
`subtreeRefsOf`。

前缀匹配是这里最容易多算的地方（桌面就是按 `peKey` 前缀匹配，`pe_id\0relative_path`、
NUL 分隔）：**分隔符必须带上**。`startsWith(peKey)` 会把 `a\0abc` 算成 `a\0ab` 的子树，
正确的写法是 `startsWith(`${peKey}\0`)`。
- **不实现也能用**：只是删除时残留的范围更大（见上面「级联只沿已加载的路径走」那条边界）。
- **抛错时按「不实现」处理**：包内 catch 住并留一条 `console.warn`，级联退化成「沿已加载路径走」——不会因此丢掉整棵树。

### `FilePreviewAdapter`：文件怎么读怎么存

```ts
type FilePreviewAdapter<NodeRef = unknown> = {
  read(ref: NodeRef): Promise<{
    content: string;
    contentType: PreviewContentType;
    metadata?: PreviewMetadata;
  }>;
  save(ref: NodeRef, content: string, lastModified?: number): Promise<SaveOutcome>;
};
```

- `read` 的「读不到」**用 metadata 表达，不要用异常**：
  - 文件不存在 → `metadata.missingFile = true`
  - 超过大小上限 → `metadata.oversized = true`（此时 `content` 为空串）
  - 格式无法渲染 → `contentType = 'unsupported'`
  - 真的读失败（网络/权限）→ 抛异常，面板会显示错误态与错误消息。
- `save` 用 `lastModified` 做乐观并发，文件已被别人改过就返回 `{ kind: 'conflict' }`。
- **保存成功必须回传新的 `lastModified`**（`{ kind: 'ok', lastModified }`）：不回传的话第二次保存会带着过期的并发条件，必然被判成假冲突。

### `viewers`：渲染不了的格式怎么办

`viewers` 是一个「内容类型 → React 组件」的注册表，**宿主注入的 viewer 优先于内置的**：

```tsx
<FileWorkspace
  source={source}
  preview={preview}
  roots={[{ ref: '', name: '项目' }]}
  viewers={{
    pdf: ({ content }) => <iframe src={content} title='pdf' />,
    word: ({ content, fileName }) => <MyWordViewer data={content} name={fileName} />,
  }}
/>
```

内置 viewer 覆盖：`markdown`、`code`、`csv`（按代码渲染）、`diff`、`image`。
`html` / `pdf` / `word` / `excel` / `ppt` / `url` / `browser` 没有内置实现——**未注册时显示「无法预览该格式」**，不会白屏。

`markdown` / `html` / `diff` 这几类还有「原文 / 预览」切换（工具栏左上角），切到「原文」用纯文本 viewer 渲染源码。

viewer 组件收到的 props 见 `FileViewerProps`：`content`、`fileName`、`language`、`readOnly`、`onChange`、`nodeRef`、`metadata`、`resolveAssetUrl`、`colorScheme`。

> **markdown 里的相对图片地址要靠宿主解析**：`resolveAssetUrl` 在 `FilePreviewPanel` 与
> `FileWorkspace`（组合件）上都有，透传给内置的 `MarkdownViewer`。不传时相对地址**原样使用**，
> 多半加载不出来。

### `contextMenuItems`：树的右键菜单

整行右击弹出的菜单由**包渲染**，宿主只提供菜单项——包是 `FileTree` / `FileWorkspace` 里
唯一碰 Arco Menu 的地方，宿主不必自己写 Dropdown：

```tsx
<FileTree
  source={source}
  roots={[{ ref: '', name: '项目' }]}
  contextMenuItems={(node) => [{ key: 'add-to-note', label: t('menu.addToNote'), onSelect: () => addToNote(node) }]}
/>
```

`contextMenuItems` 在**每次渲染时按节点求值**（不是每次右击——Arco 的 `renderTitle` 对每个
可见节点都会调一遍），`node` 是那个节点的完整信息（`ref` / `name` /
`kind`）。宿主把 `node` 接在闭包里，菜单项的回调就拿到了被右击的节点。

> 求值次数是「可见节点数 × 渲染次数」，不是「右击次数」。宿主在这个函数里做重活
> （查权限、发请求）就会按这个量级被放大——见「已知限制」第 4 条。

菜单项的类型：

| 字段       | 类型         | 说明                                                                                     |
| ---------- | ------------ | ---------------------------------------------------------------------------------------- |
| `key`      | `string`     | 宿主自定义的项标识。**包按数组下标分发**，重复 key 也不会串项（不是「按 key 查第一项」） |
| `label`    | `ReactNode`  | 菜单项文案。**宿主自己翻译后传入**——包不造任何菜单文案                                   |
| `disabled` | `boolean?`   | 禁用项点击不触发 `onSelect`，也**不会连带选中节点**                                      |
| `onSelect` | `() => void` | 点击回调。节点上下文在 `contextMenuItems(node)` 的闭包里                                 |

包负责三件宿主不必操心的事：

- **冒泡守卫**：菜单项的点击不会连带选中节点、也不会连带打开预览。**禁用项同样受守卫保护**
  （点灰的项不会顺手把节点选中、打开预览）。
- **紧凑样式**：菜单不会被 Arco 的 200px 高度帽截断（也不会退化成侧栏菜单那种 40px 行高）。
- **精确分发**：按**点击的那一项**分发，不是按 key 查第一项。

**全部菜单项都走这个入口**：包不认识「重命名 / 删除 / 添加到聊天」这类业务语义，也不会自己生成
任何菜单项。给哪些项、什么时候给，完全由宿主按节点决定（例如目录给「新建」，文件给「重命名」）。

## API 参考

### `FileWorkspace`

| prop                  | 类型                                                        | 说明                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source`              | `FileTreeSource<NodeRef>`                                   | 树的数据来源（必选）                                                                                                                                                                                         |
| `preview`             | `FilePreviewAdapter<NodeRef>`                               | 预览的读写来源（必选）                                                                                                                                                                                       |
| `roots`               | `FileTreeRoot<NodeRef>[]`                                   | 根节点（必选）。`name` 必填——包不再拿 `idOf(ref)` 兜底，漏了 `name` 就是一行空白标题。`meta.unavailable` 时该根置灰并显示 `meta.statusIcon`；`meta.removable` 只是「可被移除」的资格标记，包不生成任何菜单项 |
| `viewers`             | `FileViewerRegistry<NodeRef>`                               | 宿主注入的 viewer                                                                                                                                                                                            |
| `resolveAssetUrl`     | `(src) => string \| undefined`                              | markdown 相对图片地址的解析，透传给预览面板（契约同 `FilePreviewPanel` 同名的 prop）                                                                                                                         |
| `onSave`              | `(id, content, ref) => Promise<SaveOutcome> \| SaveOutcome` | 宿主接管保存（见下）                                                                                                                                                                                         |
| `themeVars`           | `FileWorkspaceTheme`                                        | 主题变量覆盖，以行内 style 挂在根元素上                                                                                                                                                                      |
| `colorScheme`         | `'light' \| 'dark'`                                         | 告知宿主当前配色，供 viewer 切换代码高亮主题                                                                                                                                                                 |
| `labels`              | `Partial<FileWorkspaceLabels>`                              | 词条覆盖                                                                                                                                                                                                     |
| `defaultTreeWidth`    | `number`                                                    | 树占宽百分比，默认 `30`                                                                                                                                                                                      |
| `contextMenuItems`    | `(node) => FileTreeMenuItem[]`                              | 右键菜单项（整行右击弹出），透传给树（契约同 `FileTree` 同名的 prop）                                                                                                                                        |
| `resolveDroppedFiles` | `(e) => string[]`                                           | 从拖拽事件解析出文件路径，透传给树（契约同 `FileTree` 同名的 prop）                                                                                                                                          |
| `onDropFiles`         | `(target, paths) => void`                                   | 拖到某个节点上，透传给树（契约同 `FileTree` 同名的 prop）                                                                                                                                                    |
| `onDropFilesAtRoot`   | `(paths) => void`                                           | 拖到树的空白处，透传给树（契约同 `FileTree` 同名的 prop）                                                                                                                                                    |
| `fileIconResolver`    | `(node, ctx) => ReactNode`                                  | 文件类型图标，透传给树（契约同 `FileTree` 同名的 prop）。`ctx.expanded` 是节点的展开态                                                                                                                       |
| `searchValue`         | `string`                                                    | 搜索框的**受控值**，透传给 `FileTreeSearch` 的 `value`。点中命中后想清空搜索框，在 `onPick` 里把它清掉                                                                                                       |
| `onSearchValueChange` | `(value) => void`                                           | 搜索框的输入变化回调，透传给 `FileTreeSearch` 的 `onValueChange`。给了 `searchValue` 就得配它（受控模式下搜索框不自己改值）                                                                                  |
| `onPick`              | `(hit) => void \| Promise<void>`                            | 搜索命中被点中时的回调（可选）。组合件自己已经做了「定位到树上 + 打开预览」，这个回调是**追加**的：宿主在这里清空搜索框或做别的收尾                                                                          |
| `idOf`                | `(ref) => string`                                           | 节点身份 → 字符串 id，透传给树 / 搜索 / 预览面板三处                                                                                                                                                         |
| `stateAdapter`        | `FileTreeStateAdapter<NodeRef>`                             | 展开态 / 选中态的持久化通道，透传给树（见 `FileTree` 章节）                                                                                                                                                  |
| `store`               | `TreeStore<NodeRef>`                                        | 外部注入的树 store，透传给树（见 `FileTree` 章节）                                                                                                                                                           |
| `className`           | `string`                                                    | 根元素附加类名                                                                                                                                                                                               |

`roots` 的 `meta.unavailable` 契约同 `FileTree`：不可达根的 `listChildren` 要**返回空数组**
而不是抛错，否则置灰与状态图标会被错误占位顶掉（详见 `FileTree` 章节）。

**搜索命中会先定位到树上**：命中项常在收起的目录里，只开预览的话，树上找不到它在哪。组合件
点中命中时先走 `FileTreeHandle.reveal`（展开祖先链 + 选中），再喂预览面板。`source.reveal`
抛错时**树停在原处、预览照常打开**（异常在包内吞掉）——定不了位不该连累预览。宿主要感知定位
失败，在自己的 `source.reveal` 里处理。

`onSave` 契约（**最容易踩的坑**）：传了它，工具栏的保存按钮就由宿主执行，面板不再调用 `preview.save`。宿主**必须回传结果**：

| 返回值                          | 面板行为                                                        |
| ------------------------------- | --------------------------------------------------------------- |
| `{ kind: 'ok', lastModified? }` | 当前内容记为已保存，**tab 上的脏点消失**，并更新 `lastModified` |
| `{ kind: 'conflict' }`          | 显示冲突提示，脏点保留                                          |
| `{ kind: 'failed', detail? }`   | 显示失败提示，脏点保留                                          |

只调用不回传（返回 `undefined`）等于面板不知道结果：脏点不会灭，也没有任何提示。

### `FileTree`

| prop                  | 类型                            | 说明                                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source`              | `FileTreeSource<NodeRef>`       | 树的数据来源（必选）                                                                                                                                                                                                                                   |
| `roots`               | `FileTreeRoot<NodeRef>[]`       | 根节点（必选）。`name` 必填——包不再拿 `idOf(ref)` 兜底，漏了 `name` 就是一行空白标题。`meta.unavailable` 时该根置灰并显示 `meta.statusIcon`；`meta.removable` 只是「可被移除」的资格标记，包不生成任何菜单项                                           |
| `selected`            | `NodeRef \| null`               | 受控选中项；不给则用组件内部记录                                                                                                                                                                                                                       |
| `onSelect`            | `(ref, node) => void`           | 选中回调                                                                                                                                                                                                                                               |
| `contextMenuItems`    | `(node) => FileTreeMenuItem[]`  | 右键菜单项（整行右击弹出），见下                                                                                                                                                                                                                       |
| `fileIconResolver`    | `(node, ctx) => ReactNode`      | 文件类型图标。第二个参数 `ctx.expanded` 是节点的**展开态** —— 文件夹图标通常分「合上 / 展开」两张，没有它文件夹图标永远画成合上的                                          |
| `idOf`                | `(ref) => string`               | 节点身份 → 字符串 id。默认 `String(ref)`，**对象型 ref 必须自己传**（见下）                                                                                                                                                                            |
| `stateAdapter`        | `FileTreeStateAdapter<NodeRef>` | 展开态 / 选中态的持久化通道，见下                                                                                                                                                                                                                      |
| `store`               | `TreeStore<NodeRef>`            | 外部注入的树 store，见下                                                                                                                                                                                                                               |
| `resolveDroppedFiles` | `(e) => string[]`               | 从拖拽事件解析出文件路径（如 Electron 的 `File.path`）。浏览器里 `File.path` 恒为空，包**不做平台判断**：宿主在不支持的运行时返回空数组即可，包拿到空数组连 `onDropFiles` 都不调。**它抛错包内会 catch 住**（不崩溃、不上报、只留一条 `console.warn`） |
| `onDropFiles`         | `(target, paths) => void`       | 拖到某个节点上。文件该落到哪儿由宿主决定（目录通常收进自己，文件通常收进父目录），包只给出被拖到的节点                                                                                                                                                 |
| `onDropFilesAtRoot`   | `(paths) => void`               | 拖到树的空白处（没落在任何节点标题上）                                                                                                                                                                                                                 |
| `className`           | `string`                        | 附加类名                                                                                                                                                                                                                                               |
| `themeVars`           | `FileWorkspaceTheme`            | 主题变量覆盖，以行内 style 挂在根元素上。刻意不叫 `theme`：viewer 侧的明暗是 `colorScheme`                                                                                                                                                             |
| `labels`              | `Partial<FileWorkspaceLabels>`  | 词条覆盖（树自己的文案，如「重试」「已断开，正在重连」）。与 `FileWorkspaceLabelsProvider` 是两层：provider 先兜底，这个 prop 再覆盖它                                                                                                                 |

拖拽导入只在宿主接了 `onDropFiles` / `onDropFilesAtRoot` 时才接线：没接时包**不额外
`preventDefault`、不高亮**（Arco 自己的 title 级 `onDragOver` 始终 `preventDefault`，
并会加它自己的 `arco-tree-node-title-gap-bottom` 高亮——那是 Arco 的既有行为，与本包
接不接拖拽插槽无关）。相对本包接入拖拽之前的行为，包不改变任何东西。

悬停高亮以 `data-drop-target="true"` 标在当前悬停的节点标题上（与 `data-unavailable`
同一套做法：CSS Module 会 hash 类名，data 属性才是宿主可覆盖的稳定钩子）。**加载失败的
目录也能作为落点**（它仍是一个真实的目录），拖到报错占位上会走 `onDropFiles`。

> **一次拖拽只回调一次**：拖到节点标题上时 `onDropFilesAtRoot` **不会**被调用。这道防线
> 靠的是 Arco——它的 title 级（`arco-tree-node-title`，包内 `.title` 与容器 div 之间的
> 共同祖先）`onDrop` **无条件** `stopPropagation`，drop 事件到不了容器。包自己那道
> `stopPropagation` 是**冗余但无害的防御**：Arco 的结构一变，它就变成承重的了。

**ref（`FileTreeHandle`）**：宿主用它在树上**定位**节点，最典型的场景是搜索命中后展开祖先链。

| 方法       | 签名                     | 说明                                                               |
| ---------- | ------------------------ | ------------------------------------------------------------------ |
| `reveal`   | `(ref) => Promise<void>` | 展开 `source.reveal` 给出的祖先链并选中目标                        |
| `expand`   | `(ref) => Promise<void>` | 展开一个目录（懒加载子节点）                                       |
| `reload`   | `(ref) => Promise<void>` | 重新拉取一个目录的内容（整体替换旧内容），不改变展开态、不重复订阅 |
| `collapse` | `(ref) => void`          | 折叠一个目录                                                       |
| `select`   | `(ref \| null) => void`  | 只设选中项，不展开祖先链                                           |

```tsx
const treeRef = useRef<FileTreeHandle<string>>(null);
<FileTree ref={treeRef} source={source} roots={[{ ref: '', name: '项目' }]} />;
// 搜索命中后定位：
await treeRef.current?.reveal('a/b/c.ts');
```

能力边界：这几个方法**只改树上的展开态与选中态**，**不会触发 `onSelect`**——那是「用户点了节点」
的信号，程序化的定位不是。宿主想让预览跟着走，得自己在 `reveal` 之后喂给预览面板
（`FileWorkspace` 已经这么做了，组合件里不需要自己接）。

`reveal` 拿不到祖先链时（宿主的 `source.reveal` 返回空数组）它退化成「只选中」，树不会定位。
`source.reveal` 抛错时 `reveal` 原样抛出，由宿主决定怎么处理。

`reload` 给「内容可能已经过期」的场合用：**重新拉一次**该目录的内容并**整体替换**旧的
children，而**不改变展开态、不重复订阅**。典型场景是 WS 重连后 —— 包的增量通道只提供
`onStatus('connected' | 'disconnected')`，重连时不会重发订阅也不会重拉数据，树会停在旧内容上，
直到用户手动折叠再展开某个目录。宿主在重连回调里调 `reload` 即可刷新。拉取失败时该目录
标成错误占位（与 `expand` 一致），其余树照常。

> **`reload` 只刷已在树上的目录**：给一个**树上看不见**的深层 ref 调 `reload`，数据会进
> store 的 `children`（那儿多一条**没人引用**的记录），但树上什么都不会变——契约就是
> 「不改展开态」，它不会顺带把这个目录显示出来。

**根的显示名 / 状态变化**：直接改 `roots` 里的 `name` 或 `meta` 即可，**不必重建树**。包
内部会比对根的「内容键」（身份 + 显示名 + 可达/可移除标记），变了就**只换根的壳**
（`name` 与 `meta`），已加载的 children 与展开态原样保留——树不会闪一下。

> **内容键不含 `statusIcon`**：只换状态图标、其余字段原样时，树上的图标**不会**更新
> （组件层不认为根变了）。`statusIcon` 请与 `unavailable` 一起变（两者语义上本来就同进
> 同出），或者注入外部 store、自己调 `store.syncRoots(roots)`（那条路径按引用比图标，
> 换了就生效）。详见「已知限制」。
>
> **给宿主的硬约束**：桌面这类**「图标与 `unavailable` 不总是同进同出」**的宿主，
> **必须让两者同时给**——哪怕 `unavailable` 没变，也要让它变一下（图标才会跟着刷新）。
> 只给图标、不动 `unavailable`，就只会「换图标不刷新」。

> **根的身份集合变了**（增删了根）时走的是另一条路：包的既有逻辑是**重建 store**（旧根
> 的 children 数据已经没有意义了）。宿主注入了外部 store 时，同理由宿主自己调
> `store.syncRoots(roots)`——它只换壳，根增删仍要换 store 实例。

> **不可达根的契约**：置灰只在这个根**没有**加载错误时才渲染得出来。包对每个根都会调一次
> `listChildren`，而错误占位与置灰是互斥的渲染分支——`listChildren` 抛错会显示红色错误 +
> 「重试」，`statusIcon` 与置灰全部丢失。描述「已知不可达」的根时，`listChildren` 应当
> **返回空数组**而不是抛错，这样置灰与状态图标才能正常显示。

#### `stateAdapter`：让展开态活过重新挂载

不传时树的展开态与选中态**只在内存里**：组件重新挂载（宿主切项目 / 切会话）就回到刚打开的样子。
传一个 `stateAdapter`，包就把它们交给宿主存：

```ts
type FileTreeStateAdapter<NodeRef> = {
  /** 读取状态。返回 null 表示「没有存过」。 */
  load: () => { expanded?: NodeRef[]; selected?: NodeRef | null } | null;
  /** 保存状态。 */
  save: (state: { expanded: NodeRef[]; selected: NodeRef | null }) => void;
};
```

存哪由宿主决定（localStorage / 服务端），包不碰存储：

```tsx
// key 必须带作用域（这里是 projectId）—— 见下方的「作用域」警告
const stateAdapter = useMemo<FileTreeStateAdapter<string>>(
  () => ({
    load: () => JSON.parse(localStorage.getItem(`tree-state:${projectId}`) ?? 'null'),
    save: ({ expanded, selected }) => {
      localStorage.setItem(`tree-state:${projectId}`, JSON.stringify({ expanded, selected }));
    },
  }),
  [projectId]
);

<FileTree source={source} roots={[{ ref: '', name: '项目' }]} stateAdapter={stateAdapter} />;
```

> **作用域必须由宿主分 key（最容易踩的坑）**：包**没有**「项目」概念，也不知道当前树对应哪个作用域
> ——记录存哪、按什么 key 存，包一无所知。宿主的存储若是**单 key**（`localStorage.getItem('tree-state')`），
> 多个项目会互相覆盖：项目 A 的展开态被恢复进项目 B 的树，包还会照着它去 `listChildren('A 的路径')`
> ——在 B 的数据源上请求一个不存在的路径，失败后变成 B 树上的一个**错误占位节点**。**一个作用域配一个 key。**

契约与边界：

- `save` 收到的是**变化之后**的状态（刚展开的目录在里面），不是变化前的旧快照。
- `load` 返回 `null` 表示「没有存过」——用 `null` 而不是抛错来表达「第一次打开」。
- **两个方法抛错时包内 catch 住**（只留一条 `console.warn`）：持久化坏掉不该让整棵树不可用。
- **只在第一次 `init` 时恢复**：同一个 store 再次 `init` 时不会重读，活着的状态压过磁盘上的旧快照。
  副作用是「同一个 store 换到另一个作用域」时**不会**恢复新作用域的状态、旧作用域的 `expanded`
  还留在视图里——**换作用域请换 store 实例**。`latestRootMeta`（记着「最新的根元数据」的那张表）
  **也随 store 一起换**：它只在 `syncRoots` 时更新、**从不清理**，同一个 store 第二次 `init` 时
  旧作用域的根元数据不会被回退掉。
- 恢复出来的展开目录，包会**把子节点取回来**（否则它在树上是个「展开着却空着」的目录）。
  这一步是**强制的、没有开关**：不取回就得渲染一个「展开着却空着」的目录，比慢一点更糟。
  取回是**串行**的（订 a → 加载 a → 订 a/b），与用户手动逐个点开目录的顺序一致。
- **折叠父目录不会连带清掉子目录的展开记录**（`collapse` 只删被折叠的那一个，与桌面折叠时连子目录
  订阅一起撤掉的做法不同）。所以记录里可能留下「父不在、子在」的孤儿；**恢复时包会把这类孤儿滤掉**
  ——否则包会去展开一个父目录收起的目录并订阅它，用户在树上看不见它、后端却在为它持续推送增量。
  过滤只对**路径型字符串 ref**生效（按 `/` 分段判断父级）；**对象型 ref 一律原样保留**（猜不出分隔符，
  误滤比漏滤更糟）。
- **对象型 ref 的宿主必须传 `idOf`**（且与 `FileTree` / `FilePreviewPanel` 用同一个）。原因比
  「React key 撞名」深一层：包内的簿记（展开记录、订阅表、children 映射、`===` 比较）全部按
  **引用同一性**工作，而 JSON 往返之后 `load` 返回的是**反序列化的新实例**——不归一的话，恢复出来的
  目录会「展开着却空着」「折叠收不起来」「订阅退不掉」，三处同时坏且**完全静默**。包内部维护一张
  「id → 规范实例」的 intern 表，所有簿记入口先归一；这张表的键来自 `idOf`，没有它表不启用
  （字符串 ref 本就按值相等，不受影响）。
- 宿主每次渲染传新对象也没关系：包用 ref 兜住最新的通道，store 不会因此重建。

> **恢复出来的选中态不会打开预览面板**：`FileWorkspace` 的选中态有两条轨道——组件自己的 state（喂预览）
> 与 store 里的 `view.selected`（喂树的高亮）。`stateAdapter` 恢复的是**后者**。所以在组合件里，恢复的
> 是「树上那个文件被高亮」，**预览面板仍是空的**，用户得自己点一下。`FileTree` 单独用时没有这个问题。
> （要让预览也跟着恢复，宿主自己在恢复后调 `FilePreviewPanel` 的打开路径——包不做这个决定。）

> `stateAdapter` **只在包自建 store 时生效**。同时注入 `store` 时，持久化通道随那个 store 一起
> 由宿主决定（`createTreeStore` 的 `stateAdapter` 选项）。

#### `store`：让状态活过组件本身

默认路径下 store 挂在组件的 `useMemo` 里，组件重新挂载就重建——树被整个重载一遍，看起来是「闪一下」。
把 store 提到宿主侧（模块级单例 / 按项目缓存），状态就能活过组件：

```tsx
// 模块级：store 的生命周期由宿主掌握，与组件无关
//（`createTreeStore` / `TreeStore` 从包入口导出）
const stores = new Map<string, TreeStore<string>>();

const storeFor = (id: string, source: FileTreeSource<string>, roots: FileTreeRoot<string>[]) => {
  let store = stores.get(id);
  if (!store) {
    store = createTreeStore(source, { roots, stateAdapter });
    stores.set(id, store);
    void store.init(roots).then(() => store!.expand(roots[0].ref));
  }
  return store;
};

<FileTree source={source} roots={roots} store={storeFor(projectId, source, roots)} />;
```

**生命周期语义（重要）**：注入外部 store 后，**包不接管它的生命周期**——

| 事项                     | 默认（自建 store） | 注入 `store`   |
| ------------------------ | ------------------ | -------------- |
| `init`（拉根的子节点）   | 挂载时自动调       | **宿主自己调** |
| 自动展开根               | 会                 | **不会**       |
| 卸载时 `dispose`（退订） | 会                 | **不会**       |
| `source` 变化时重建      | 会                 | **不会**       |

为什么这么定：包替宿主 `init` 就等于每次挂载都重新拉一遍根、重新展开一次，树照样闪——那正是
注入要消除的东西。包替宿主 `dispose` 则会让订阅在组件卸载时消失，store 活过组件也没意义。

`source` 变化时**不重建**同理：重建等于注入没意义。要换数据源，宿主换一个 store 实例传进来。

> **不换 store 的后果**：树会**静默地继续用旧数据源**——旧 `source` 的增量照样进来并显示在树上，
> 新 `source` 的内容一个也进不来，而且**不会报任何错**。这类静默错误没有任何运行时信号，
> 换数据源时务必连 store 一起换。

**注入 store 时，这两件事包不会替你做**：

| store 方法                    | 包（自建 store 时）                     | 注入 `store` 时            |
| ----------------------------- | --------------------------------------- | -------------------------- |
| `reload(ref)`                 | 包只在挂载时 `init`，之后**从不**重拉   | **宿主自己在重连回调里调** |
| `syncRoots(roots)`            | 根的内容键变了就自动调                  | **宿主自己调**             |

`reload` 与 `expand` 的区别：它**不碰展开态、不碰订阅**，只重新拉一次该目录的内容并整体替换
旧的 children（复用同一条 `loadChildren` 路径，失败时把该目录标成错误占位）。`syncRoots`
只换根的壳（`name` 与 `meta`），已加载的 children 与展开态原样保留；**根的身份集合变了**
（增删了根）时它只会把新根挂成「未加载」，那种情况请换 store 实例。

`syncRoots` 是**幂等**的：没有实质变化时不写视图（写视图会通知订阅者、触发重渲，宿主每次
渲染都调一次就成了死循环）。它还记着一份「最新的根元数据」，所以宿主要在 `init` 落盘**之前**
调它（`init` 是异步的，最后一步才写根）也不会被 `init` 盖掉。

### `FilePreviewPanel`

| prop              | 类型                           | 说明                                                                                                            |
| ----------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `adapter`         | `FilePreviewAdapter<NodeRef>`  | 预览的读写来源（必选）                                                                                          |
| `fileRef`         | `NodeRef`                      | 要显示的文件；变化时重新读取                                                                                    |
| `viewers`         | `FileViewerRegistry<NodeRef>`  | 宿主注入的 viewer                                                                                               |
| `resolveAssetUrl` | `(src) => string \| undefined` | 解析 markdown 里的相对图片地址                                                                                  |
| `colorScheme`     | `'light' \| 'dark'`            | 配色方案                                                                                                        |
| `onSave`          | 同 `FileWorkspace`             | 宿主接管保存                                                                                                    |
| `openSeq`         | `number`                       | 「打开」请求的序号，见下                                                                                        |
| `idOf`            | `(ref) => string`              | 节点身份 → 字符串 id，也是 tab 的 id。默认 `String(ref)`，**对象型 ref 必须自己传**（且与 `FileTree` 用同一个） |
| `className`       | `string`                       | 附加类名                                                                                                        |

面板自带多标签：宿主切文件只是往 store 里加一个 tab，不会把上一个顶掉。

**`openSeq`——想让「关掉的文件再点一次能重新打开」就必须用它**：面板靠 `fileRef` 的变化触发打开，而 `fileRef` 的值没变时 React 不会重跑副作用。把 `fileRef` 设成同一个值是完全没效果的。宿主每次想打开文件就把 `openSeq` 加一：

```tsx
const [seq, setSeq] = useState(0);

<FilePreviewPanel adapter={preview} fileRef={ref} openSeq={seq} />;
// 用户点了文件：
setRef(nextRef);
setSeq((s) => s + 1);
```

- tab 已经开着 → 只是聚焦，**不会重读内容**。
- tab 已经被关掉 → 重新打开并读取。

（组合件 `FileWorkspace` 内部已经维护了这个序号，用它不需要关心。）

### 其余组件

- `FilePreviewPanel`：`adapter`、`fileRef`、`viewers`、`resolveAssetUrl`、`colorScheme`、`onSave`、`openSeq`、`idOf`、`className`（见上表）。
- `FileTreeSearch`：`onSearch`、`searching`、`hits`、`onPick`、`renderHitActions`、`idOf`、`value`、`onValueChange`、`className`，类型 `FileTreeSearchProps<NodeRef>`。包内不认识 `NodeRef`，命中项由宿主喂进来。
  - **搜索是边打边搜的**：`onSearch` 每次输入变化都回调一次（空串表示清空搜索），宿主自己决定要不要节流。组合件里包不做任何节流，直接把 query 交给 `source.search`。
  - **`source.search` 的 Promise 必须会 settle**：组合件只在它落定后（`.finally`）才把 `searching` 置回 false。宿主的后端若是「新请求顶掉旧请求、旧请求不发终态」这种语义，那个 Promise 就永不落定——搜索框**永久停在「搜索中…」**，且没有任何超时或取消机制。宿主必须自己 resolve（返回空数组）或 reject（按「无命中」处理）。
  - **点中命中后要清空搜索框时，用受控 `value`**：给了 `value`，输入框的值就由宿主决定（宿主再配 `onValueChange` 收输入变化）。不给则组件自持输入值（现在的行为）。桌面点中命中后会清空输入并取消搜索——不然结果列表一直盖着已定位的树。
  - `onPick` 可以返回 promise（宿主常要先定位再打开预览）；**包不接住它**——它是 fire-and-forget，reject 会变成 unhandled rejection，宿主自己保证不抛。
  - `renderHitActions(hit)` 渲染宿主动作（如「加入聊天」）。位置在命中行**内部**、名字与路径之后——命中行是纵向布局，所以视觉上它落在**这一行的下方**，不是右侧。插槽里的点击**不会连带触发 `onPick`**——包对插槽做了 `stopPropagation`，因为「加入聊天」和「定位到树」在宿主那边是互斥语义。
  - 命中项的图标走 `FileSearchHit.icon`（宿主自绘的 `ReactNode`），渲染在**名字左边**（同一行横向排布）。路径与动作仍在下方。
  - 命中被宿主的上限截断时，给至少一条命中标上 `limitReached: true`，列表下方会显示「搜索结果过多，仅显示前 N 项」（N 取当前实际条数，词条 `searchLimitReached` 可覆盖）。
  - `idOf` 与 `FileTree` / `FilePreviewPanel` 必须是同一个：三处的 key / tab id 都靠它。
- `FilePreviewTabs`：`tabs`、`activeTabId`、`onSwitchTab`、`onCloseTab`、`onContextMenu`、`onClosePanel`。
- `FilePreviewToolbar`：`contentType`、`viewMode`、`onViewModeChange`，以及 `onSplitScreenToggle` / `onDownload` / `onRefresh` / `leftExtra` / `rightExtra` 等可选插槽。
- `FileStateMessage`：`status`（`missing` / `oversized` / `unsupported` / `error`）、`title`、`detail`、`action`。
- `FileTreeContextMenu`：`items`、`onSelect`、`children`、`trigger`，类型 `FileTreeContextMenuProps`。右键菜单容器，**包内唯一碰 Arco Menu 的地方**（见下）。

### `FileTreeContextMenu`：右键菜单容器

`FileTree` 的右键菜单由它渲染，但**它本身也是公开导出**——宿主自建树（不用包里的 `FileTree`）时可以直接用，不必自己写 Dropdown、更不必直接碰 Arco：

```tsx
<FileTreeContextMenu items={[{ key: 'copy', label: t('menu.copy'), onSelect: () => copy(path) }]}>
  <span>{name}</span>
</FileTreeContextMenu>
```

| prop       | 类型                                        | 说明                                                        |
| ---------- | ------------------------------------------- | ----------------------------------------------------------- |
| `items`    | `FileTreeMenuItem[]`                        | 菜单项。**空数组 = 不渲染菜单**（也不弹层，触发器原样渲染） |
| `onSelect` | `(item, index) => void`                     | 组件级回调（可选）：被点的那一项 + 它的下标                 |
| `children` | `ReactNode`                                 | 触发器（整行标题）                                          |
| `trigger`  | `'contextMenu' \| 'click' \| 'both'`       | 触发方式，默认 `'contextMenu'`（右击）。`'click'` 是**点**触发器（浏览器里没有右击语义时用，例如桌面 WebUI 的行尾「⋯」按钮），`'both'` 两者都触发 |

`trigger='click'` 时**触发器就是 `children`**：若 `children` 是整行标题，「点标题弹菜单」
会与「点标题选中 / 展开节点」冲突 —— 所以 `FileTree` **不**给整行接点击触发，宿主要接就
把它套在行尾的按钮上。

> **宿主把触发器套在行尾按钮上时，那个按钮必须自己 `stopPropagation`。**
> 包的守卫只管**菜单项**的点击（往菜单方向），不管**触发器**的点击（往行方向）——
> 按钮的 click 会照常冒泡进树行的 `onSelect`，于是「点 ⋯ 弹菜单」同时把这一行选中了。
> 桌面那侧就是这么写的（`e.stopPropagation()` 之后再开菜单），可参照
> `packages/desktop/src/renderer/pages/conversation/explorer/ExplorerPanel.tsx:338`
> （行号仅供参照，不随包改动）。
>
> **包内兜不住这个**：`children` 是 `ReactNode`，要拦冒泡就得 `clone` 它并改写它的
> `onClick`——不可靠（宿主给的是任意节点，甚至可能是 Fragment）。所以这条由宿主自己兜。

`items` 的每一项是 `FileTreeMenuItem`：`{ key, label, disabled?, onSelect? }`（见上文「`contextMenuItems`：树的右键菜单」的字段表）。包按**点击的那一项**分发（重复 `key` 也不串项）。

容器负责三件宿主不必操心的事：

- **冒泡守卫**：菜单项的点击不会冒泡进祖先的 `onClick` / `onSelect`——**禁用项同样受保护**（Arco 在 `disabled` 时不调菜单级回调，所以守卫额外挂在菜单根节点上兜底）。
- **紧凑样式**：菜单不会被 Arco 的 200px 高度帽截断，也不会退化成侧栏菜单那种 40px 行高。
- **精确分发**：按点击的那一项分发，不是按 key 查第一项。

**`onSelect` 与 `item.onSelect` 都会触发**（不是二选一）：项自己的回调负责干活，组件级回调负责让宿主统一收口（例如统一关菜单 / 统一记账）。用 `FileTree` / `FileWorkspace` 时**宿主拿不到组件级这个回调**——那条路径只暴露 `contextMenuItems`，走的是项级 `onSelect`（组件级回调在树内部刻意不转发，转发会让同一项的回调跑两遍）。组件级 `onSelect` 只在宿主**直接使用 `FileTreeContextMenu`** 时可用。

### 对外 API 面

宿主能 `import` 的东西**只有包入口**——`package.json` 的 `exports` 只开放 `.` 与 `./styles.css`，没有子路径。

**值导出**：

| 分类        | 导出                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 组件        | `FileWorkspace`、`FileTree`、`FileTreeSearch`、`FilePreviewPanel`、`FilePreviewTabs`、`FilePreviewToolbar`、`FileStateMessage`、`FileTreeContextMenu` |
| 内置 viewer | `MarkdownViewer`、`CodeViewer`、`DiffViewer`、`ImageViewer`                                                                                           |
| store 工厂  | `createTreeStore`、`createPreviewStore`、`isDirty`                                                                                                    |
| 主题        | `defaultTheme`、`themeToStyle`                                                                                                                        |
| 词条        | `FileWorkspaceLabelsProvider`、`useLabels`、`zhCNLabels`、`enLabels`                                                                                  |
| 测试夹具    | `createMemorySource`、`createMemoryDeltaSource`                                                                                                       |
| 常量        | `PACKAGE_NAME`                                                                                                                                        |

**类型导出**：各组件的 `*Props`（如 `FileTreeProps`、`FileWorkspaceProps`、`FileTreeContextMenuProps`）、`FileTreeHandle`、端口类型（`FileTreeSource`、`FilePreviewAdapter`、`FileTreeWatchHandlers`、`FileTreeStateAdapter`、`FileViewerProps`、`FileViewerRegistry`）、数据模型（`FileTreeNode`、`FileTreeRoot`、`FileTreeRootMeta`、`FileTreeDelta`、`FileTreeMenuItem`、`FileSearchHit`）、预览模型（`PreviewContentType`、`PreviewMetadata`、`PreviewStatus`、`SaveOutcome`、`PreviewTabModel`）、store 类型（`TreeStore`、`TreeView`、`PreviewStore`、`PreviewStoreState`）、`FileWorkspaceLabels`、`FileWorkspaceTheme`，以及夹具的 `MemorySourceOptions` / `MemoryTree` / `MemoryDeltaSource`。

### 类型

| 类型                            | 说明                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FileTreeNode<NodeRef>`         | `{ ref, name, kind: 'dir' \| 'file', childrenLoaded? }`                                                                                                     |
| `FileTreeDelta<NodeRef>`        | `{ type: 'add', parent, node }` / `{ type: 'remove', parent, ref }` / `{ type: 'rename', parent, ref, name, newRef }` / `{ type: 'modified', parent, ref }` |
| `FileTreeRoot<NodeRef>`         | `{ ref, name, meta? }`，根节点条目（见 `roots` prop）                                                                                                       |
| `FileTreeRootMeta`              | 根节点元数据：`unavailable?` / `statusIcon?` / `removable?` 等                                                                                              |
| `FileSearchHit<NodeRef>`        | `{ ref, name, detail?, icon?, limitReached? }`。`limitReached` 由**宿主**标注「结果被上限截断」，包据此提示「仅显示前 N 项」——包内不知道宿主截没截。`icon` 是**宿主自绘的节点**，渲染在名字左边（图标集是宿主自己的，包不认识） |
| `FileTreeMenuItem`              | 树右键菜单的菜单项：`{ key, label, disabled?, onSelect? }`（见「核心概念」的右键菜单一节）                                                                  |
| `FileTreeHandle<NodeRef>`       | `{ reveal, expand, reload, collapse, select }`，`FileTree` 通过 ref 暴露                                                                                       |
| `FileTreeStateAdapter<NodeRef>` | `{ load, save }`，展开态 / 选中态的持久化通道（见 `FileTree` 章节）                                                                                         |
| `TreeStore<NodeRef>`            | 树 store 的接口，`FileTree` 的 `store` prop 用它注入                                                                                                        |
| `TreeView<NodeRef>`             | 树 store 的视图快照：`snapshot` / `expanded` / `selected` / `hits` / `searching` / `connection`                                                             |
| `PreviewStore<NodeRef>`         | 预览 store 的接口（多 tab 的打开 / 关闭 / 编辑 / 保存）                                                                                                     |
| `PreviewStoreState<NodeRef>`    | 预览 store 的状态：`{ tabs, activeTabId }`                                                                                                                  |
| `PreviewTabModel<NodeRef>`      | 单个预览 tab 的模型：内容、保存基准、状态、元数据。`isDirty(tab)` 判断脏                                                                                    |
| `PreviewContentType`            | `markdown` / `diff` / `code` / `html` / `pdf` / `ppt` / `word` / `excel` / `image` / `csv` / `unsupported` / `url` / `browser`                              |
| `PreviewMetadata`               | `title` / `fileName` / `language` / `oversized` / `sizeBytes` / `thresholdBytes` / `lastModified` / `targetLine` / `targetColumn` / `missingFile`           |
| `SaveOutcome`                   | `{ kind: 'ok', lastModified? }` / `{ kind: 'conflict' }` / `{ kind: 'failed', detail? }`                                                                    |

## 宿主接入清单

把包接到一个真实宿主（桌面、其它应用）时，包**刻意不做**的事都落到了宿主这一侧：样式要靠宿主映射成主题变量、文案要靠宿主桥接、连接恢复后要靠宿主重新声明订阅并重新取数。下表是「宿主必须提供 / 必须承担」的全集——**每一条都不实现也能跑，但每一条不实现都有明确的可见后果**：

| 项                | 宿主怎么做                                                                                                                                                                        | 不做的后果                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **主题变量映射**  | `themeVars`（或宿主自己的样式表）把 15 个 `--fw-*` 逐个映射到宿主的变量。**深浅两套都要给** —— 见「主题定制」的变量清单与「契约 3」                                                | 落回包内的默认调色板（Arco 蓝），与宿主主题对不上；只改浅色时深色模式被包内的深色规则盖掉         |
| **文案桥**        | `labels`（`Partial<FileWorkspaceLabels>`）或 `FileWorkspaceLabelsProvider`。树自己的「重试」「已断开，正在重连」等文案走这条通道 —— 包不读宿主的 i18n                              | 树与面板显示包自带的中文默认值，与宿主的语言/语气不一致                                          |
| **重连后重新取数** | 连接恢复的回调里对受影响的目录调 `FileTreeHandle.reload(ref)`（或外部 store 的 `store.reload(ref)`）                                                                           | 树停在断线前的内容上，直到用户手动折叠再展开某个目录                                              |
| **重连后重声明订阅** | **宿主在自己的 `source.watch` 实现里承担**。包只在目录**展开**时调一次 `watch`，之后不再重调；`watched` 的键按**引用同一性**命中，包认不出「这条订阅已经失效了」                    | 连接恢复后包不再发任何订阅请求，宿主后端不会自动重推 —— 增量永久断流，且**没有任何报错**          |
| **`subtreeRefsOf`** | 可选。给「这个 ref 的整棵子树有哪些 ref」。不实现时删除的级联清理只沿**已加载的路径**走。**返回值不被校验**——你列什么包就清什么                                                                 | 中间目录没加载过时，更深处已加载的记录（展开标记、订阅、`children`）清不掉，留在树上；反过来，多列一个 ref 会把它一起清掉 |
| **`source.search` 的 Promise 必须 settle** | 无论后端怎么回，这个 Promise 都要 resolve 或 reject                                                                                                                          | 后端的「supersede 旧请求、不发终态」语义会让 Promise 永不 settle，搜索框**永久卡在加载态**（`searching` 只在这个 Promise 落定后才置回 false） |
| **树的 `idOf`**   | **对象型 ref 必传**，且 `FileTree` / `FileTreeSearch` / `FilePreviewPanel` 三处用同一个                                                                                        | 默认的 `String(ref)` 对 `{ path }` 一律是 `'[object Object]'`：树的 React key 全撞、预览 tab 坍缩成一个；持久化恢复时展开态归一也失效 |

### 两条容易漏的

**重连的两半必须都接**。它们的分工是（也见「核心概念」里 `watch` 那一节）：

| 要做的事             | 谁负责                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **重新声明增量订阅** | **宿主，在自己的 `watch` 实现里**。包不重发：订阅的「身份」只有宿主知道（包内不认识 `NodeRef`），包只能转调一次 `watch`                                       |
| **重新取一份数据**   | **宿主调 `reload`**：重新拉一次该目录的内容并整体替换旧的 children，不改变展开态、不重复订阅                                                                    |

只做前一半，树上还是旧内容（订阅是新的，但断线期间的那段变更谁也没推）；只做后一半，重连后的增量一条也进不来。

**`subtreeRefsOf` 的「不实现」有边界，不是「没有」**：包内沿已加载的 `children` 遍历，中间某个目录自己没加载过时，从它出发就走不到更深处已加载的记录。那些残留不是「看不见的垃圾」而是**用户可见的幽灵节点**（父目录删了，子目录还挂在那儿、还展开着、后端还在为它推送）。宿主若知道自己的层级关系（路径型 ref 通常一行就能写），就值得实现。

## 主题定制

两种方式，**推荐 `themeVars`**（与载入顺序无关）：

```tsx
<FileWorkspace
  source={source}
  preview={preview}
  roots={[{ ref: '', name: '项目' }]}
  themeVars={{
    '--fw-accent': '#7c3aed',
    '--fw-radius': '8px',
  }}
/>
```

`themeVars` 只接受以 `--` 开头的键，会被写成根元素上的行内 style。

也可以在自己的样式表里覆盖同名变量，但必须遵守上面的**契约 2**（晚于包样式表）与**契约 3**（成对提供深色值）。

### `--fw-*` 变量清单

| 变量                   | 用途                                                  |
| ---------------------- | ----------------------------------------------------- |
| `--fw-bg-1`            | 最底层背景                                            |
| `--fw-bg-2`            | 次级背景（面板、输入框）                              |
| `--fw-bg-3`            | 三级背景（悬浮、选中底色）                            |
| `--fw-text-primary`    | 主要文字                                              |
| `--fw-text-secondary`  | 次要文字                                              |
| `--fw-text-tertiary`   | 弱化文字（占位符、说明）                              |
| `--fw-border`          | 描边                                                  |
| `--fw-accent`          | 主色                                                  |
| `--fw-accent-hover`    | 主色悬浮态                                            |
| `--fw-accent-soft`     | 主色浅底                                              |
| `--fw-accent-contrast` | 主色底上的文字/图标色                                 |
| `--fw-danger`          | 危险色                                                |
| `--fw-warning`         | 警告色                                                |
| `--fw-radius`          | 圆角                                                  |
| `--fw-font-size`       | 基础字号                                              |
| `--fw-font-mono`       | 等宽字体（代码、diff；**无默认值**，`var()` 里带兜底，不映射也能用） |

`tokens.css` 里**只定义了 15 个**（`--fw-font-mono` 是第 16 个，故意不给默认值——它靠 `var(--fw-font-mono, ui-monospace, …)` 的兜底）。浅色值写在 `:root`、深色值写在 `[data-theme='dark'], .dark`；`--fw-radius` / `--fw-font-size` / `--fw-font-mono` 只有浅色一套（尺寸类变量不随明暗变）。

## 国际化

包自带中英词条，**不传 `labels` 即默认中文**。要覆盖单个词条：

```tsx
<FileWorkspace
  source={source}
  preview={preview}
  roots={[{ ref: '', name: '项目' }]}
  labels={{ save: 'Save', searchPlaceholder: 'Search' }}
/>
```

完整的词条类型是 `FileWorkspaceLabels`（`save`、`searchPlaceholder`、`searchLimitReached`、`saveConflict`、`saveFailed`、`noTabs`、`closeTab`、`source`、`preview`、`unsavedChanges`、`missingFileTitle`、`oversizedTitle`、`unsupportedTitle`、`loadFailed`、`retry`、`connectionLost` 等）。

`searchLimitReached` 里的 `{{count}}` 是**占位符**，由包替换成实际命中条数。词条因此是纯字符串而不是函数——`labels` prop 是 `Partial<FileWorkspaceLabels>`，函数会挡住整键覆盖。

**覆盖 `searchLimitReached` 时必须保留 `{{count}}`**：这是静默失败——漏了占位符不报错、不告警，提示就变成一句没有数字的话，用户无从知道被截断了。包只替换**第一处** `{{count}}`。

也可以整包换掉：

```tsx
import { FileWorkspaceLabelsProvider, enLabels } from '@badouwork/file-workspace';

<FileWorkspaceLabelsProvider labels={enLabels}>
  <FileTree source={source} roots={[{ ref: '', name: '项目' }]} />
</FileWorkspaceLabelsProvider>;
```

包外单独使用 `FileTree` / `FilePreviewPanel` 时，需要自己套 `FileWorkspaceLabelsProvider`（不套也能用，此时是中文默认值）。

## 已知限制

诚实列出当前版本的限制：

1. **markdown viewer 不支持 mermaid 图表，也不做代码块高亮**。内置 `MarkdownViewer` 只渲染 GFM、LaTeX（KaTeX）与换行；代码块保持纯文本。需要图表或高亮的话，宿主在把内容交给 viewer 前处理，或自己注入一个 viewer。
2. **关闭有未保存修改的 tab 时不会二次确认**。点了就关，脏内容随之丢失。宿主需要的话，可以在 `onSave` 之外自行接管关闭逻辑。
3. **`dist/` 有 500+ 个文件**（实测 505 个，codemirror 的语言包被整体打进了产物）。装包体积会明显变大（约 13 MB），构建产物目录也会比较碎。
4. **`source` / `preview` / `viewers` / `contextMenuItems` 必须是稳定引用**。父组件每次渲染都新建对象（或新建函数）的话，内部 store 会被重建，已展开的目录会收起、已打开的 tab 会消失。用 `useMemo` / `useRef` 持有它们。**这是当前实现的已知限制，尚未解决。** 树这一侧现在多两条出路：展开态/选中态用 `stateAdapter` 持久化，或者用 `store` prop 把 store 提到宿主侧（两者都见 `FileTree` 章节）。预览面板那侧（`preview` / `viewers`）还没有等价出口。`contextMenuItems` 这一侧的症状轻一些但**方向相同**：它是**每次渲染时按节点求值**的（见上文），宿主每次渲染新建数组 + 新建闭包会让 droplist 反复重建；实测不产生可观察的行为问题，但宿主若在这个函数里做非平凡的事（查权限、发请求），代价是「可见节点数 × 渲染次数」——不是「右击次数」。
5. **已经打开过的文件再次被选中时不会重新读取**。同一个 `fileRef` 再次成为活动文件时只聚焦已有 tab，不重读磁盘内容；需要刷新请关掉该 tab 再重新打开（`FilePreviewPanel` 的 `openSeq` 会让面板重新读取）。
6. **大文件（超过 30 000 字符）会关闭语法高亮**，内容本身不会被截断。
7. **目录改名后的身份迁移依赖宿主实现 `renameRef`**。不实现时改名只换节点名，子树的展开态会失效（表现为「改名后子目录都收起了」）。包内**不猜**哪些 ref 属于该子树——`NodeRef` 对包内是不透明的，用字符串前缀去判对对象型 ref 会误伤整棵树。
8. **`modified` 增量只进不出**。`snapshot.modified` 记了「收到过 modified 的节点」，但包**不提供清除入口**：`withChildren` / `withError` 都不动它，也没有任何 UI 消费它。何时清除取决于宿主怎么消费这个标记（消费完就 take 掉？渲染一次就清？）——那是宿主的协议，包不该发明。宿主要清就自己拿旧集合重建快照。
9. **搜索有两条互不相通的轨道**。组合件（`FileWorkspace`）的搜索走组件自己的 state（`FileTreeSearch` + `source.search`）；`TreeStore` 上另有一套 `search` / `hits` / `searching`——**它没有被任何组件消费**（`FileTree` 不读它），单独用 `FileTree` + 自建 store 时也不会自动接上。两套搜索源不会互相同步：树上没有「搜索高亮」这类依赖 store 搜索态的渲染。要用 store 那条轨道，得自己订阅 `view.hits` 渲染结果列表。
10. **右键菜单不支持图标字段与分组**。菜单项的 `label` 是 `ReactNode`，宿主要图标就自己在 `label` 里给节点；分隔线 / 二级菜单暂不支持（Arco 的 `Menu.ItemGroup` 能做，需要时再加）。
11. **加载失败的目录右击不弹菜单**。加载失败的目录会渲染成错误占位（错误文案 + 「重试」按钮），包在这个分支里**先于菜单项求值就返回了**，所以它没有右键菜单。这与拖拽不一致——**加载失败的目录仍然可以作为拖拽落点**（能拖进去）。宿主若希望失败目录也能出菜单（例如「复制路径」「重试」），当前包给不了；这不是 bug，是「错误占位保持不变」的设计选择。
12. **删除的级联清理只沿已加载的路径走**。中间某个目录自己没加载过时，包从它出发遍历不到更深处已加载的记录，那些残留（展开标记、订阅、`children` 记录）清不掉——层级关系只有宿主知道，包内不猜（`NodeRef` 对包内是不透明的）。**宿主可实现 `source.subtreeRefsOf` 覆盖该边界**（见上文契约）；不实现时残留的范围就停在这里。
13. **`source.subtreeRefsOf` 的返回值不被校验——你列什么，包就清什么**。宿主谓词多列一个 ref，那个 ref 的 `children` 记录、展开态与订阅会一起被清掉；多列一个**兄弟目录**，它就会从树上消失。包内**不做交集校验、不做前缀校验**（不认识 `NodeRef` 的结构，无从判断哪些 ref 真的是后代）。这是**有意的信任边界**：宁可信任宿主，也不猜结构误伤整棵树。实现谓词时前缀匹配要带上分隔符（`pe_id\0relative_path` 那种，NUL 分隔）。
14. **组件层的「根内容键」不含 `statusIcon`，只换图标不会刷新**（**实测确认**）。组件用「身份 + 显示名 + `unavailable` + `removable`」当内容键来决定要不要调 `syncRoots`，`statusIcon` 刻意不进键——宿主给的 React 节点每次渲染都是新引用，按引用比等于永远判定为「变了」，会引发无意义的重渲。后果：**只换 `statusIcon`、其余字段原样时，树上的状态图标不更新**（哪怕是「无 → 有」）。实践里 `statusIcon` 总与 `unavailable` 同进同出（见 `FileTreeRootMeta`），所以只有「可达状态下换图标」才碰得到；注入外部 store 时不受此影响（`store.syncRoots` 由宿主直接调，`sameMeta` 那条路径是按引用比 `statusIcon` 的，换了就生效）。
15. **`fileIconResolver` 的签名是 `(node, ctx) => ReactNode`，`ctx` 带展开态**。这是相对「只有一个参数」的旧写法的**签名变更**：只接第一个参数的旧写法仍然合法（JS 少接参数不报错），但**读 `ctx.expanded` 的代码必须先确认版本**。包内保证第二个参数恒有值（`{ expanded: boolean }`），`expanded` 是「这个目录当前是否展开着」——加载失败的目录不算展开（它显示错误占位，展开箭头留着让用户重试）。
