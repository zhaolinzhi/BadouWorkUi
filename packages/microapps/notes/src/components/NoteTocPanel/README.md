# NoteTocPanel —— 笔记目录

编辑区左侧的「目录」窄条与标题树面板。标题从 **Vditor 已渲染的 DOM** 读，
不是解析 Markdown 字符串。

## 文件

| 文件                      | 职责                                                   |
| ------------------------- | ------------------------------------------------------ |
| `outline.ts`              | 纯函数：读标题、算当前章节、算缩进、判有无子条目       |
| `useNoteOutline.ts`       | `MutationObserver` + `scroll` 监听 → 目录树 / 当前章节 |
| `index.tsx`               | 渲染（窄条 + 面板）与点击                              |
| `NoteTocPanel.module.css` | 样式（只用语义 token）                                 |

## 为什么读 DOM 而不是扫 Markdown

1. 围栏代码块里的 `# xxx` 在 DOM 里是 `<pre><code>` 的内容，**天然不会被误收**。
   自己扫 Markdown 就得自己维护围栏状态机 —— 等于把 `VditorEditor.tsx` 里
   `collapseBlankLines` 那套逻辑再抄一遍。
2. 顺带拿到真实 DOM 元素 —— 滚动定位与当前章节判定都要用它。
3. 「AI 帮写」回填走 `execCommand('insertHTML')`，插的是 HTML；DOM 观察对
   「用户打字」「模型回填」「外部 setValue」三种来源一视同仁。

## 三个非显而易见的实现约束

1. **编辑器是异步就绪的。** Vditor 的 `lute.min.js` 异步加载，挂载瞬间
   `getRoot()` 返回 `null`。`useNoteOutline` 因此轮询等节点出现（200ms × 50 次）
   再挂 observer。
2. **重算必须做去重。** `MutationObserver` 对逐键打字都会触发；不去重的话
   `setItems(新数组)` 会让 React 重渲染整棵树，箭头跟着抖。判据：条目数 +
   每项 `level` / `text` / `element` 引用全同 → 保持旧数组引用。
   `element` 必须一起比 —— Vditor 的 undo/redo 与外部 `setValue` 会**整体重建**
   标题 DOM，那时 `level`/`text` 可以完全不变，只比结构就会把 `items` 留在
   **已脱离文档的旧节点**上，点目录项滚不动。打字只改文本节点，标题元素不重建，
   所以去重照旧命中。
3. **折叠集合要清孤儿。** 存的是「被折叠的 id」，标题删掉后那个 id 已不存在 ——
   每次条目变化后过滤一遍，否则集合无限增长。

## 两个已知取舍

1. **条目 id 用出现序号**（`h-0` / `h-1` …）。Vditor 不给标题写稳定 id
   （它自己的 `outlineRender` 会临时改标题 id，且随重渲染变）。代价：删掉中间
   一个标题会让后面条目的序号前移，折叠态可能错位一项。换文本哈希会在
   「两个同名标题」时整棵塌掉，更糟。
2. **折叠隐藏的当前章节不自动展开**，只高亮它最近的**可见祖先**（隐藏项根本没渲染，
   高亮它自己无从谈起）。自动展开会让用户滚动时目录自己抽动。

## 怎么验收

```bash
# 测试必须从仓库根跑 —— --root 会让 jsdom 失效（document is not defined）
bunx vitest run packages/microapps/notes --testTimeout=30000
```

视觉验收走微应用 standalone（`vite dev` 7992），种子数据里有一篇
`目录演示：多层级标题` 的笔记专门用来验缩进、折叠与代码块排除。
