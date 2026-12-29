/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 目录识别的**纯逻辑** —— 不碰 React，jsdom 里可直接测。
 *
 * 为什么读 DOM 而不是解析 Markdown 字符串
 * ====================================
 * 1. 围栏代码块里的 `# xxx` 在 Vditor 的 DOM 里是 `<pre><code>` 的内容，
 *    **天然不会被误收**；自己扫 Markdown 就得自己维护围栏状态机（等于把
 *    `VditorEditor.tsx` 里 `collapseBlankLines` 那套围栏逻辑再抄一遍）。
 * 2. 顺带拿到真实 DOM 元素 —— 滚动定位与当前章节判定都要用它。
 * 3. 「AI 帮写」回填走 `execCommand('insertHTML')`，插的是 HTML；DOM 观察对
 *    「用户打字」「模型回填」「外部 setValue」三种来源一视同仁。
 *
 * 已知取舍（详见同目录 README.md）
 * ==============================
 * 条目 id 用**出现序号**：Vditor 不给标题写稳定 id（它自己的 `outlineRender`
 * 会临时改标题的 id，且随重渲染变），序号是这里唯一可控的键。代价是删掉中间
 * 一个标题会让后面条目的序号整体前移 —— 折叠态可能错位一项。换文本哈希会在
 * 「两个同名标题」时整棵塌掉，更糟。
 */

/** 目录里的一条 —— 对应正文里的一个标题元素。 */
export type OutlineItem = {
  /** 出现序号拼出来的键（'h-0' / 'h-1' …）—— 只用于 React key 与折叠集合。 */
  id: string;
  /** 1–6，来自 tagName。 */
  level: number;
  /** 标题文本（`textContent` 去首尾空白）。 */
  text: string;
  /** 指向真实标题元素 —— 滚动定位与当前章节判定用。 */
  element: HTMLElement;
};

/** 标题元素的选择器 —— h1–h6。 */
const HEADING_SELECTOR = 'h1,h2,h3,h4,h5,h6';

/**
 * 判定「当前章节」时，标题要越过容器顶部多少像素才算「已进入视野」。
 *
 * 0 的话标题正好贴到容器上沿时还高亮不上；给一点余量让手感跟得上滚动。
 */
export const ACTIVE_EDGE_OFFSET = 24;

/**
 * 从编辑区根节点读标题列表。
 *
 * **不限定层级深度** —— Vditor 的 `setListItemHeading` 会把标题塞进 `<li>`，
 * 列表里的标题同样要进目录；`querySelectorAll` 天然覆盖这种嵌套。
 */
export function readOutline(root: HTMLElement): OutlineItem[] {
  const headings = Array.from(root.querySelectorAll<HTMLElement>(HEADING_SELECTOR));
  return headings.map((element, index) => ({
    id: `h-${index}`,
    level: Number(element.tagName.slice(1)),
    text: (element.textContent ?? '').trim(),
    element,
  }));
}

/**
 * 算「当前章节」的下标 —— 正文里最后一个「已经越过容器顶部」的标题。
 *
 * 为什么用 `getBoundingClientRect` 而不是 `offsetTop`：编辑区有
 * `max-width: 1280px` + `margin: 0 auto` + `padding`，`offsetTop` 链会穿过
 * 定位祖先，算出来的值不可靠。
 *
 * **返回值的两种含义**
 * ==================
 * - `-1`：**文档里一条标题都没有**（`items` 为空）—— 没有章节可言。
 * - `0`：有标题，但**一条都还没越过阈值线** —— 用户此刻在第一个标题之前
 *   （文档开头），所以**第一条就是当前章节**。
 * - `>= 1`：最后越过阈值线的那条标题。
 *
 * **为什么「还没越过阈值线」要返回 0 而不是 -1**
 * -------------------------------------------
 * 短笔记（正文一屏装得下）打开时，编辑区的 `padding: 32px 48px` 让第一个
 * 标题的 top 比容器顶高出 padding —— 已经越过 `ACTIVE_EDGE_OFFSET`（24px）
 * 的阈值线。于是没有任何标题满足条件，早先的实现返回 -1，目录里**一条都
 * 不高亮**，用户看到的是「目录全是灰的」，像是功能坏了。
 *
 * 语义上用户此时就在第一个标题**之前**，第一条正是「当前章节」。
 *
 * 注意与「文档里没有标题」区分开：那是 `items.length === 0`，仍返回 -1。
 */
export function findActiveOutlineIndex(root: HTMLElement, items: OutlineItem[]): number {
  if (items.length === 0) return -1;
  const edge = root.getBoundingClientRect().top + ACTIVE_EDGE_OFFSET;

  // 默认值是第一条 —— 一条都没越过阈值线时，用户在文档开头，第一条就是当前章节。
  let active = 0;
  for (let index = 0; index < items.length; index += 1) {
    if (items[index]!.element.getBoundingClientRect().top <= edge) {
      active = index;
    } else {
      // 标题按文档顺序排列 —— 第一个在下面的，后面的只会在更下面。
      break;
    }
  }
  return active;
}

/**
 * 缩进层级 —— **累积嵌套深度**（树里的第几层），不是绝对层级，也不是与
 * 上一条的层级差。
 *
 * 用「祖先层级栈」从 0 遍历到 `index` 算出来：
 * 1. 先弹出栈顶所有 `>= 当前层级` 的 —— 那些祖先分支已经结束；
 * 2. 栈里剩的就是当前条目的祖先，栈长即深度；
 * 3. 再把当前层级压栈。
 *
 * 由此得到的深度：
 * - `h1, h2, h3` → 0, 1, 2（h3 是 h2 的子级，缩进两级）
 * - `h1, h3` → 0, 1（**跳级只缩进一级** —— 不留下大段空白）
 * - `h2, h2` → 0, 0（同级兄弟齐平）
 * - `h3, h1, h2` → 0, 0, 1（回到顶层后重新起算）
 *
 * 深度只取决于**原始序列**里的祖先链，与折叠状态无关 —— 折叠掉的祖先仍然是
 * 祖先，所以缩进不会因为折叠而错位。因此必须用**原数组**加原下标调用。
 *
 * 单条 O(n) 前缀计算；目录条目只有几十条，够用。
 */
export function indentLevelOf(items: OutlineItem[], index: number): number {
  if (index < 0 || index >= items.length) return 0;

  /** 当前条目的祖先层级 —— 栈顶是最近的祖先。 */
  const ancestors: number[] = [];

  for (let i = 0; i <= index; i += 1) {
    const level = items[i]!.level;
    // 弹出所有「已结束」的祖先分支 —— 层级 >= 当前层级的不是祖先。
    while (ancestors.length > 0 && ancestors[ancestors.length - 1]! >= level) {
      ancestors.pop();
    }
    // 栈里剩的就是当前条目的祖先 —— 栈长即嵌套深度。
    if (i === index) return ancestors.length;
    ancestors.push(level);
  }

  return 0;
}

/**
 * 这一条有没有**子条目** —— 扁平序列里下一条的层级严格更大。
 *
 * 不先建树：缩进与折叠都直接在扁平数组上算，就没有「树与数组不一致」这类问题。
 */
export function hasChildrenOf(items: OutlineItem[], index: number): boolean {
  const next = items[index + 1];
  return next !== undefined && next.level > items[index]!.level;
}

/** 一条可见的目录项 —— 连同它在**原数组**里的下标。 */
export type VisibleOutlineItem = {
  item: OutlineItem;
  /** 在原数组里的下标 —— 缩进与「当前章节」判定都按原下标算。 */
  index: number;
};

/**
 * 算出哪些条目可见 —— 被折叠项的**后代**藏起来。
 *
 * 「后代」的判定：扁平序列里，从被折叠项往后，层级**严格大于**它的那一段连续
 * 条目（层级回退到等于或小于时，隐藏块结束）。
 *
 * 返回值带**原数组下标** —— 不能在过滤后的数组上重算缩进与「有无子条目」，
 * 中间少了几条会让那些判定全部错位。
 */
export function visibleOutlineItems(items: OutlineItem[], collapsedIds: string[]): VisibleOutlineItem[] {
  const hidden = new Set<string>();
  let hiddenLevel = 0;

  for (const item of items) {
    if (hiddenLevel > 0) {
      if (item.level > hiddenLevel) {
        hidden.add(item.id);
        continue;
      }
      // 层级回退了 —— 隐藏块到这儿结束，这条是可见的。
      hiddenLevel = 0;
    }
    if (collapsedIds.includes(item.id)) {
      hiddenLevel = item.level;
    }
  }

  return items.map((item, index) => ({ item, index })).filter(({ item }) => !hidden.has(item.id));
}

/**
 * 「当前章节」该高亮**哪一条可见条目**。
 *
 * 当前章节可能藏在某个折叠项的下面（用户折叠了它，然后滚到它那一节）——
 * 那时它的条目**根本没渲染**，高亮会落空。所以向上找最近的**可见祖先**
 * 来高亮：用户至少知道自己在哪一节里。
 *
 * 返回值是**原数组下标**（-1 表示没有可高亮的）。
 */
export function resolveActiveVisibleIndex(
  items: OutlineItem[],
  visible: VisibleOutlineItem[],
  activeIndex: number
): number {
  if (activeIndex < 0 || activeIndex >= items.length) return -1;

  // 当前章节自己可见 → 就是它。
  if (visible.some((entry) => entry.index === activeIndex)) return activeIndex;

  // 向上找最近的可见祖先：层级严格小于当前章节的那一条里，最近的可见者。
  const activeLevel = items[activeIndex]!.level;
  for (let index = activeIndex - 1; index >= 0; index -= 1) {
    if (items[index]!.level >= activeLevel) continue;
    if (visible.some((entry) => entry.index === index)) return index;
  }
  return -1;
}
