/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * `outline.ts` 的用例 —— 目录识别的全部判定规则。
 *
 * 为什么读 DOM 而不是解析 Markdown（实现依据，别改回去）：
 * 围栏代码块里的 `# xxx` 在 DOM 里是 `<pre><code>` 的内容，天然不会被误收；
 * 自己扫 Markdown 就得自己维护围栏状态机。
 *
 * jsdom 的 `getBoundingClientRect()` 恒为全 0 —— 量当前章节的用例必须自己打桩
 * （与 `VditorEditor.dom.test.tsx` stub `document.execCommand` 同一手法）。
 */
import { describe, expect, it } from 'vitest';
import {
  findActiveOutlineIndex,
  hasChildrenOf,
  indentLevelOf,
  readOutline,
  resolveActiveVisibleIndex,
  visibleOutlineItems,
  type OutlineItem,
} from '../outline';

/** 造一个 `.vditor-reset` 编辑区，内容是一段 HTML。 */
const makeRoot = (html: string): HTMLElement => {
  const root = document.createElement('pre');
  root.className = 'vditor-reset';
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
};

describe('readOutline', () => {
  it('收 h1–h6，按文档顺序给出层级与文本', () => {
    const root = makeRoot(`
      <h1>深圳院</h1>
      <h2>一、整体交流情况</h2>
      <h3>1.1 已投入的ai创新</h3>
      <p>正文不是标题</p>
      <h6>六级标题</h6>
    `);

    expect(readOutline(root).map((item) => [item.level, item.text])).toEqual([
      [1, '深圳院'],
      [2, '一、整体交流情况'],
      [3, '1.1 已投入的ai创新'],
      [6, '六级标题'],
    ]);
  });

  it('围栏代码块里的 `# xxx` 不算标题', () => {
    // 代码块在 Vditor 的 DOM 里是 `<pre><code>` —— 里面的 `#` 只是文本。
    const root = makeRoot(`
      <h2>真标题</h2>
      <pre><code># 这不是标题\n## 也不是</code></pre>
    `);

    expect(readOutline(root).map((item) => item.text)).toEqual(['真标题']);
  });

  it('段落里的 `#` 文本不算标题', () => {
    const root = makeRoot('<p># 我是普通段落</p>');
    expect(readOutline(root)).toHaveLength(0);
  });

  it('列表项里的标题也算（Vditor 会把标题塞进 li）', () => {
    const root = makeRoot('<ul><li><h3>列表里的三级标题</h3></li></ul>');
    expect(readOutline(root).map((item) => [item.level, item.text])).toEqual([[3, '列表里的三级标题']]);
  });

  it('id 是出现序号，与层级无关', () => {
    const root = makeRoot('<h4>甲</h4><h1>乙</h1>');
    expect(readOutline(root).map((item) => item.id)).toEqual(['h-0', 'h-1']);
  });

  it('文本去掉首尾空白；空标题仍占一条', () => {
    const root = makeRoot('<h2>   有字   </h2><h2><br></h2>');
    expect(readOutline(root).map((item) => item.text)).toEqual(['有字', '']);
  });

  it('没有标题时返回空数组', () => {
    expect(readOutline(makeRoot('<p>只有正文</p>'))).toEqual([]);
  });
});

describe('visibleOutlineItems', () => {
  it('折叠一项后隐藏它的后代，但保留它自己', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3><h2>丁</h2>');
    const items = readOutline(root);

    const visible = visibleOutlineItems(items, ['h-1']);

    expect(visible.map((entry) => entry.item.text)).toEqual(['甲', '乙', '丁']);
  });

  it('后代全部隐藏 —— 层级回退处重新可见', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3><h3>丁</h3><h2>戊</h2>');
    const items = readOutline(root);

    const visible = visibleOutlineItems(items, ['h-1']);

    expect(visible.map((entry) => entry.item.text)).toEqual(['甲', '乙', '戊']);
  });

  it('返回的 index 是原数组下标（缩进按原位置算）', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3><h2>丁</h2>');
    const items = readOutline(root);

    const visible = visibleOutlineItems(items, ['h-1']);

    expect(visible.map((entry) => entry.index)).toEqual([0, 1, 3]);
  });

  it('没有折叠时全部可见', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2>');
    const items = readOutline(root);

    expect(visibleOutlineItems(items, [])).toHaveLength(2);
  });
});

describe('resolveActiveVisibleIndex', () => {
  it('当前章节可见时就是它', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2>');
    const items = readOutline(root);
    const visible = visibleOutlineItems(items, []);

    expect(resolveActiveVisibleIndex(items, visible, 1)).toBe(1);
  });

  it('当前章节藏在折叠项里时高亮最近的可见祖先', () => {
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3>');
    const items = readOutline(root);
    // 折叠「乙」→ 「丙」被藏起来；当前章节正是「丙」。
    const visible = visibleOutlineItems(items, ['h-1']);

    expect(resolveActiveVisibleIndex(items, visible, 2)).toBe(1);
  });

  it('没有可高亮的（-1）时返回 -1', () => {
    const root = makeRoot('<h1>甲</h1>');
    const items = readOutline(root);
    const visible = visibleOutlineItems(items, []);

    expect(resolveActiveVisibleIndex(items, visible, -1)).toBe(-1);
  });
});

describe('indentLevelOf', () => {
  it('层层递进时深度逐级增加（h3 是 h2 的子级，缩进两级）', () => {
    const items = readOutline(makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3>'));
    expect(indentLevelOf(items, 0)).toBe(0);
    expect(indentLevelOf(items, 1)).toBe(1);
    expect(indentLevelOf(items, 2)).toBe(2);
  });

  it('跳级时只缩进一级 —— 不留下大段空白', () => {
    const items = readOutline(makeRoot('<h1>甲</h1><h3>乙</h3>'));
    expect(indentLevelOf(items, 0)).toBe(0);
    expect(indentLevelOf(items, 1)).toBe(1);
  });

  it('同级兄弟齐平', () => {
    const items = readOutline(makeRoot('<h2>甲</h2><h2>乙</h2>'));
    expect(indentLevelOf(items, 0)).toBe(0);
    expect(indentLevelOf(items, 1)).toBe(0);
  });

  it('层级回退后重新起算', () => {
    const items = readOutline(makeRoot('<h3>甲</h3><h1>乙</h1><h2>丙</h2>'));
    expect(indentLevelOf(items, 0)).toBe(0);
    expect(indentLevelOf(items, 1)).toBe(0);
    expect(indentLevelOf(items, 2)).toBe(1);
  });

  it('深度只看祖先链 —— 与折叠状态无关', () => {
    // 折叠掉 h2 后它仍是 h3 的祖先，缩进不能因此错位。
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3>');
    const items = readOutline(root);
    const visible = visibleOutlineItems(items, ['h-1']);

    expect(visible.map((entry) => [entry.item.text, indentLevelOf(items, entry.index)])).toEqual([
      ['甲', 0],
      ['乙', 1],
    ]);
    // 被折叠隐藏的 h3 若重新可见，深度仍是 2。
    expect(indentLevelOf(items, 2)).toBe(2);
  });

  it('折叠分支之后的兄弟仍与该分支的祖先对齐', () => {
    // 折叠掉「乙」后，「丁」是可见的兄弟 —— 深度必须按**原数组**的祖先链算，
    // 不能因为中间的「丙」被藏起来而错位一级。
    const root = makeRoot('<h1>甲</h1><h2>乙</h2><h3>丙</h3><h2>丁</h2>');
    const items = readOutline(root);
    const visible = visibleOutlineItems(items, ['h-1']);

    expect(visible.map((entry) => [entry.item.text, indentLevelOf(items, entry.index)])).toEqual([
      ['甲', 0],
      ['乙', 1],
      ['丁', 1],
    ]);
  });

  it('下标越界时返回 0', () => {
    const items = readOutline(makeRoot('<h1>甲</h1>'));
    expect(indentLevelOf(items, -1)).toBe(0);
    expect(indentLevelOf(items, 5)).toBe(0);
  });
});

describe('hasChildrenOf', () => {
  it('下一条层级更大时有子条目', () => {
    const items = readOutline(makeRoot('<h1>甲</h1><h2>乙</h2>'));
    expect(hasChildrenOf(items, 0)).toBe(true);
  });

  it('下一条层级相同或更浅时没有子条目', () => {
    const items = readOutline(makeRoot('<h1>甲</h1><h1>乙</h1><h2>丙</h2>'));
    expect(hasChildrenOf(items, 0)).toBe(false);
    expect(hasChildrenOf(items, 1)).toBe(true);
  });

  it('最后一条没有子条目', () => {
    const items = readOutline(makeRoot('<h1>甲</h1><h2>乙</h2>'));
    expect(hasChildrenOf(items, 1)).toBe(false);
  });

  it('与缩进深度自洽 —— 有子条目当且仅当下一条深一层', () => {
    // 「下一条层级更大」= 下一条是本条的子级 = 下一条的嵌套深度 = 本条 + 1。
    // 两个函数必须给出同一个答案，否则折叠箭头和缩进会互相矛盾。
    const cases = [
      '<h1>甲</h1><h2>乙</h2><h3>丙</h3>',
      '<h1>甲</h1><h3>乙</h3>',
      '<h2>甲</h2><h2>乙</h2>',
      '<h3>甲</h3><h1>乙</h1><h2>丙</h2>',
      '<h1>甲</h1><h2>乙</h2><h2>丙</h2><h3>丁</h3>',
      '<h2>甲</h2><h4>乙</h4><h3>丙</h3><h4>丁</h4>',
    ];

    for (const html of cases) {
      const items = readOutline(makeRoot(html));
      for (let index = 0; index < items.length; index += 1) {
        const next = items[index + 1];
        if (!next) continue;
        const expected = indentLevelOf(items, index + 1) === indentLevelOf(items, index) + 1;
        expect(hasChildrenOf(items, index)).toBe(expected);
      }
    }
  });
});

describe('findActiveOutlineIndex', () => {
  /** 给标题元素打 `getBoundingClientRect` 桩 —— jsdom 恒返回 0。 */
  const stubRect = (element: HTMLElement, top: number): void => {
    element.getBoundingClientRect = () =>
      ({ top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top }) as DOMRect;
  };

  /** 容器自己的 rect 也打桩（容器就是传进去的那个 root）。 */
  const stubRootRect = (root: HTMLElement, top: number): void => {
    root.getBoundingClientRect = () =>
      ({ top, bottom: top + 400, left: 0, right: 800, width: 800, height: 400, x: 0, y: top }) as DOMRect;
  };

  const build = (): { root: HTMLElement; items: OutlineItem[] } => {
    const root = makeRoot('<h1>一</h1><h2>二</h2><h3>三</h3>');
    const items = readOutline(root);
    stubRootRect(root, 100);
    stubRect(items[0]!.element, 50); // 已滚过
    stubRect(items[1]!.element, 110); // 刚过阈值线
    stubRect(items[2]!.element, 300); // 还在下面
    return { root, items };
  };

  it('选最后一个「top <= 容器顶部 + 阈值」的标题', () => {
    const { root, items } = build();
    // 容器 top=100，阈值 24 → 线在 124。h1(50) ✓、h2(110) ✓、h3(300) ✗ → 下标 1。
    expect(findActiveOutlineIndex(root, items)).toBe(1);
  });

  it('有标题但都还没越过阈值线 → 返回 0（第一条就是当前章节）', () => {
    /*
     * **短笔记的典型形状**：正文一屏装得下，编辑区有 `padding: 32px 48px`，
     * 所以第一个标题的 top 比容器顶高出 padding —— 已经越过 24px 的阈值线。
     * 用户此时**就在第一个标题之前**（文档开头），第一条就是「当前章节」。
     *
     * 返回 -1 会让目录里一条都不高亮 —— 用户看到的是「目录全是灰的」。
     */
    const root = makeRoot('<h1>一</h1><h2>二</h2>');
    const items = readOutline(root);
    stubRootRect(root, 500);
    stubRect(items[0]!.element, 700);
    stubRect(items[1]!.element, 800);
    expect(findActiveOutlineIndex(root, items)).toBe(0);
  });

  it('复刻浏览器实测的短笔记形状 —— 第一条有 padding 偏移', () => {
    // 实测数据：容器 top=99、阈值线=123，第一个标题 top=131（容器 padding 32px）。
    const root = makeRoot('<h1>深圳院</h1><h2>一、整体交流情况</h2>');
    const items = readOutline(root);
    stubRootRect(root, 99);
    stubRect(items[0]!.element, 131);
    stubRect(items[1]!.element, 243);
    expect(findActiveOutlineIndex(root, items)).toBe(0);
  });

  it('滚到中间 → 返回最后越过阈值线的那条', () => {
    // 前面几条已越过、后面几条还没 —— 取「最后越过的那条」，不能退化成第一条。
    const root = makeRoot('<h1>一</h1><h2>二</h2><h3>三</h3>');
    const items = readOutline(root);
    stubRootRect(root, 100); // 阈值线在 124
    stubRect(items[0]!.element, 50); // ✓
    stubRect(items[1]!.element, 110); // ✓
    stubRect(items[2]!.element, 300); // ✗
    expect(findActiveOutlineIndex(root, items)).toBe(1);
  });

  it('所有标题都已滚过时返回最后一条', () => {
    const root = makeRoot('<h1>一</h1><h2>二</h2>');
    const items = readOutline(root);
    stubRootRect(root, 0);
    stubRect(items[0]!.element, -200);
    stubRect(items[1]!.element, -100);
    expect(findActiveOutlineIndex(root, items)).toBe(1);
  });

  it('没有标题时返回 -1', () => {
    const root = makeRoot('<p>正文</p>');
    expect(findActiveOutlineIndex(root, [])).toBe(-1);
  });
});
