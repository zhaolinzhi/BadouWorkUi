/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import Vditor from 'vditor';
import 'vditor/dist/index.css';
import React, { useEffect, useId, useImperativeHandle, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppContext } from '../AppContext';
import { buildNoteAssetUrl, collapseNoteAssetPaths, expandNoteAssetPaths } from '../api/assetPaths';

type VditorTheme = 'light' | 'dark';

/** 编辑器里的一段选区 —— 「AI 帮写」引用它、回填时用它。 */
export type NoteSelection = {
  /** 选中的纯文本。 */
  text: string;
  /** DOM Range —— 回填时要恢复它（AI 请求往返期间选区会丢）。 */
  range: Range | null;
};

/**
 * 编辑器对外的命令句柄 —— 面板通过 ref 调它做回填。
 *
 * 三个方法都返回 `false` 表示「做不了」（编辑器没就绪 / Range 已失效），
 * 调用方据此提示用户，而不是静默失败。
 */
export type VditorEditorHandle = {
  /**
   * 最近一次上报的选区。
   *
   * 注意生命周期陷阱：用户点击面板按钮的瞬间，焦点离开编辑器，
   * selectionchange 会把当前选区冲成 null —— 消费方必须在
   * `onSelectionChange` 回调时快照选区，不能在提交时才调 `getSelection()`。
   */
  getSelection: () => NoteSelection | null;
  /** 用 HTML 替换 Range 覆盖的内容 —— Range 已失效时返回 false。 */
  replaceRange: (range: Range, html: string) => boolean;
  /** 在 Range 之后插入 HTML；range 为 null 时插到当前光标处。 */
  insertAfterRange: (range: Range | null, html: string) => boolean;
  /**
   * 编辑区根节点（`.vditor-reset`）—— 目录识别、滚动定位都要挂在它上面。
   *
   * lute 没加载完时 Vditor 还没把编辑区 DOM 建出来，返回 `null`；消费方
   * （`useNoteOutline`）据此不开始观察，等下一次调用再试。
   */
  getRoot: () => HTMLElement | null;
};

interface VditorEditorProps {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  onLeaveFirstLine?: (content: string) => void;
  theme: VditorTheme;
  placeholder?: string;
  /** 选区变化时上报 —— 「AI 帮写」用它做「引用选区」。 */
  onSelectionChange?: (selection: NoteSelection | null) => void;
  /** 笔记 id —— 图片落在 `<笔记目录>/assets/<noteId>/` 下,上传接口要用。 */
  noteId: string;
}

/**
 * 「更多」按钮的图标。
 *
 * Vditor 的自定义工具栏项把 `icon` 原样塞进 innerHTML,而工具栏按钮默认
 * `font-size: 0`(图标靠 svg 撑开),纯文本的「···」会看不见 —— 所以这里塞一段
 * `currentColor` 的 SVG,颜色跟着主题走。
 */
const MORE_ICON =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
  '<circle cx="3.5" cy="8" r="1.5" /><circle cx="8" cy="8" r="1.5" /><circle cx="12.5" cy="8" r="1.5" /></svg>';

/**
 * 工具栏的功能项 —— 顺序对齐设计稿笔记页的 `.notes-formatting`:
 * 撤销/重做 → 插入 → 粗体/斜体/删除线/高亮 → 正文 → 列表/待办/缩进 →
 * 链接等 → 全屏/编辑模式/更多。
 *
 * 这里只调整**顺序**,功能项仍然是 Vditor 自带的(外观由 CSS 改成设计稿样式)。
 */
const TOOLBAR: Array<string | IMenuItem> = [
  'undo',
  'redo',
  '|',
  'insert-after',
  'insert-before',
  '|',
  'bold',
  'italic',
  'strike',
  'inline-code',
  '|',
  'headings',
  '|',
  'list',
  'ordered-list',
  'check',
  'indent',
  'outdent',
  '|',
  'link',
  'upload',
  'table',
  'code',
  'quote',
  'line',
  'emoji',
  '|',
  'fullscreen',
  'edit-mode',
];

/** 组装完整工具栏 —— 末尾追加「更多」分组(它的提示文案要走 i18n)。 */
const buildToolbar = (moreTip: string): Array<string | IMenuItem> => [
  ...TOOLBAR,
  {
    name: 'more',
    icon: MORE_ICON,
    tip: moreTip,
    toolbar: ['both', 'code-theme', 'content-theme', 'export', 'outline', 'preview', 'devtools', 'help'],
  },
];

/**
 * 估算提示框的宽度。
 *
 * Vditor 的提示框是 CSS 伪元素(`::after`),量不到真实宽度 —— 只能按文案长度
 * 估:中文一个字约 12px,英文约 7px,再加上内边距。
 */
const estimateTipWidth = (label: string): number => {
  let width = 24;
  for (const char of label) {
    // CJK 与全角字符按 12px 估,其余按 7px。
    width += /[⺀-鿿＀-￯]/.test(char) ? 12 : 7;
  }
  return width;
};

/**
 * 「插入下方」要落到**当前块末尾**的块级元素选择器。
 * 段落（p）/ 各级标题 / 列表项 / 引用 / 代码块 / 表格单元格都算块。
 */
const BLOCK_SELECTOR = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th';

/**
 * 把选区折叠到 range 终点所在**块级元素**的末尾。
 *
 * 「插入下方」的内容要落在当前块下面 —— 只折叠到选区末尾的话，插入点还在
 * 段落中间，浏览器会把段落切成两半、内容夹在两段文字中间。找不到块级祖先
 * （终点直接挂在容器上）时退回「选区末尾」。
 */
const collapseToBlockEnd = (range: Range): Range => {
  let node: Node = range.endContainer;
  if (node.nodeType === Node.TEXT_NODE && node.parentElement) node = node.parentElement;
  const block = node instanceof Element ? node.closest(BLOCK_SELECTOR) : null;
  const collapsed = range.cloneRange();
  if (block) {
    collapsed.selectNodeContents(block);
  }
  collapsed.collapse(false);
  return collapsed;
};

/**
 * 把 markdown 里**连续的空行**收敛成一个。
 *
 * Markdown 语义上连续空行与单个空行等价（都只是分段），但编辑器里连续空行
 * 会变成一排**空段落** —— 一大片空白，而且退格删不掉（光标进不去那些空段落）。
 * 笔记里这样的空行多半是早先的插入操作留下的（替换 / 插入只动选中的部分，
 * 选区之外的空行原封不动）。
 *
 * **代码块里不能动** —— 代码块内的空行是代码的一部分（语句之间的视觉分隔），
 * 压掉它就是悄悄改用户的代码。所以这里逐行扫，认 ```` ``` ```` / `~~~` 围栏，
 * 只在围栏外面收敛。
 *
 * 围栏没闭合时（用户敲了 ```` ``` ```` 还没补回来）**后面一律不收敛**：
 * 宁可少收几个空行，也不能把代码吃掉。
 */
export const collapseBlankLines = (markdown: string): string => {
  if (!markdown.includes('\n\n\n')) return markdown;

  const fenceRe = /^\s{0,3}(```|~~~)/;
  const lines = markdown.split('\n');
  const out: string[] = [];
  // 围栏没闭合时 inFence 会一直为 true —— 后面一律原样保留。
  let inFence = false;

  for (const line of lines) {
    if (fenceRe.test(line)) {
      // 围栏开关：进入 / 退出代码块。围栏内的空行原样保留。
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    // 围栏外的连续空行只留第一个
    if (line.trim() === '' && out.length > 0 && out[out.length - 1]?.trim() === '') continue;
    out.push(line);
  }
  return out.join('\n');
};

/**
 * 是不是一个「空段落」—— Vditor 把空段落渲染成 `<p><br></p>`。
 *
 * 含图片 / 表格 / 分隔线的段落不算 —— 那是有内容的段落。
 *
 * 导出给单测（纯函数，不碰 Vditor 实例）。
 */
export const isEmptyParagraph = (element: Element): boolean => {
  if (element.tagName !== 'P') return false;
  if (element.textContent?.trim()) return false;
  return !element.querySelector('img, table, hr, input');
};

/**
 * 「编辑器形态 → 正文形态」的回写 —— 收敛空段落之后交给上层用。
 *
 * `getValue()` 拿到的是**编辑器形态**（图片是完整 URL），而笔记正文里存的是
 * **相对路径**。直接把前者交给上层，笔记里会被存下 `http://…/assets/…`，
 * 正文与编辑器来回转换就对不上了（图裂）。
 *
 * 所以回写前必须走 `collapseNoteAssetPaths`。导出给单测（纯函数）。
 */
export const toNoteMarkdownFromEditor = (markdown: string): string => collapseNoteAssetPaths(markdown);

/**
 * 收敛编辑器里的连续空段落，并把**收敛后的内容回写**给上层。
 *
 * 只清 DOM 是不够的：插入动作触发 input 事件时，上层已经拿到了当时的
 * markdown（**带空行**）并存进了笔记；等 React 把那个值回写回来，空段落
 * 又被渲染回来了 —— 看着像「清了个寂寞」。
 *
 * 所以这里清完 DOM 再重新取值回写：上层状态和编辑器内容就此一致 ✓
 * （Markdown 语义不变：连续空行与单个空行都只是分段）。
 */
export const cleanupEmptyParagraphs = (vditor: Vditor, onChanged: (markdown: string) => void): void => {
  const editor = vditor.vditor?.element?.querySelector('.vditor-reset') as HTMLElement | null;
  if (!editor) return;
  const before = vditor.getValue();
  collapseEmptyParagraphs(editor);
  const after = vditor.getValue();
  if (after !== before) {
    // 回写干净的内容 —— 上层（笔记内容）也跟着干净。
    //
    // 这里拿到的还是**编辑器形态**（图片是完整 URL）—— 交给上层之前必须换回
    // **正文形态**（相对路径），否则笔记里存下的是 `http://…/assets/…`，
    // 正文与编辑器来回转换就对不上了。
    const collapsed = toNoteMarkdownFromEditor(after);
    onChanged(collapsed);
  }
};

/**
 * 把**连续**的空段落收敛成一个。
 *
 * 为什么需要：替换 / 插入是「在段落中间塞进块级内容」，浏览器会把原段落切成
 * 几段，切口可能留下空段落；连续的空段落（Markdown 里是连续空行）在编辑器里
 * 表现为一片空白，而且**退格删不掉**（光标进不去那些空段落，只能用方向键
 * 跳过）—— 用户看着就是「插入完凭空多出一片空行」。
 *
 * Markdown 语义上连续空行与单个空行等价（都只是分段），所以收敛掉多余的
 * 不改变内容 ✓。只在这个操作**之后**跑一次，不在每次输入时跑。
 */
export const collapseEmptyParagraphs = (root: HTMLElement): void => {
  const walk = (parent: Element): void => {
    let previousWasEmpty = false;
    for (const child of Array.from(parent.children)) {
      if (isEmptyParagraph(child)) {
        // 连续的第二个及以后的空段落 —— 删掉。
        if (previousWasEmpty) {
          child.remove();
          continue;
        }
        previousWasEmpty = true;
      } else {
        previousWasEmpty = false;
      }
      walk(child);
    }
  };
  walk(root);
};

const VditorEditor = React.forwardRef<VditorEditorHandle, VditorEditorProps>((props, ref) => {
  const { value, onChange, onBlur, onLeaveFirstLine, theme, placeholder, onSelectionChange, noteId } = props;
  const ctx = useAppContext();
  const { t } = useTranslation();
  const baseApi = ctx.baseApi;
  const token = ctx.token;
  const rawId = useId();
  const containerId = `vditor-${rawId.replace(/:/g, '')}`;
  const vditorRef = useRef<Vditor | null>(null);
  // `new Vditor()` returns synchronously but vditor.lute is set only after the
  // async lute.min.js script load — getValue()/setValue() throw until then.
  const readyRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const onLeaveFirstLineRef = useRef(onLeaveFirstLine);
  onLeaveFirstLineRef.current = onLeaveFirstLine;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  /** 最近一次选区 —— 句柄的 getSelection 读它。 */
  const selectionRef = useRef<NoteSelection | null>(null);
  // Track whether the cursor was previously inside the first block so
  // we only fire onLeaveFirstLine on the *transition* out, not on every
  // selection change while already outside.
  const wasInFirstBlockRef = useRef(false);
  const leaveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Capture the latest `value` so the `after` callback (set once at mount) can
  // sync whatever the prop has become by the time lute finishes loading.
  //
  // 编辑器里放的永远是**完整 URL**(相对路径浏览器解析不出来,图会裂),
  // 正文里存的永远是**相对路径** —— 两者由 expand/collapse 互相转换。
  const expandedValue = useMemo(() => expandNoteAssetPaths(value, baseApi), [value, baseApi]);
  const valueRef = useRef(expandedValue);
  valueRef.current = expandedValue;
  // 记住自己最后一次发出的正文 —— 上层回传的就是它,不该再当成"外部变化"写回去。
  // 没有它,setValue → input → onChange → setValue 会转成死循环。
  const lastEmittedRef = useRef<string | null>(null);
  // Vditor 实例只创建一次,语言切换后不重建 —— 提示文案用 ref 带进去。
  const moreTipRef = useRef(t('settings.notesMore', { defaultValue: '更多' }));
  moreTipRef.current = t('settings.notesMore', { defaultValue: '更多' });

  useEffect(() => {
    const vditor = new Vditor(containerId, {
      value: expandedValue,
      mode: 'wysiwyg',
      lang: 'zh_CN',
      theme: theme === 'dark' ? 'dark' : 'classic',
      placeholder: placeholder ?? '',
      height: '100%',
      toolbar: buildToolbar(moreTipRef.current),
      cache: { enable: false },
      cdn: './vditor',
      // Vditor calls `options.customWysiwygToolbar(type, popover)` whenever
      // the user interacts with a wysiwyg block (footnote, blockquote, table,
      // heading, etc.). The option is typed as optional, but Vditor 3.11.x
      // invokes it unconditionally without a null check, throwing on the
      // first interaction. A no-op preserves the default empty popover and
      // unblocks the input event chain.
      customWysiwygToolbar: () => {},
      after: () => {
        readyRef.current = true;
        // The value effect below already runs on prop changes, but if the prop
        // change arrived BEFORE lute finished loading, that effect saw
        // readyRef=false and skipped. Catch up here.
        if (vditor.vditor && vditor.getValue() !== valueRef.current) {
          vditor.setValue(valueRef.current);
        }
      },
      upload: {
        url: `${baseApi}/notes/${noteId}/assets`,
        fieldName: 'file',
        accept: 'image/*',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        success: async (editorElement: HTMLElement, responseText: string) => {
          const editor = vditorRef.current;
          // 「上传中...」的提示是 Vditor 自己弹的(`validateFile`),自定义
          // success 回调不会替它收起 —— 不收的话它会一直挂在屏幕上。
          editor?.vditor?.tip.hide();
          try {
            const response = JSON.parse(responseText) as {
              success: boolean;
              data?: string;
            };
            if (!response.success || !response.data) return;
            // 后端返回的是**正文相对路径**(`assets/<noteId>/<file>`),图片已经
            // 落在 `<笔记目录>/assets/<noteId>/` 下了 —— 不用再转 base64。
            //
            // 编辑器 DOM 里放完整 URL:相对路径浏览器解析不出来,图会裂。
            // 保存时 `input` 回调会把它换回相对路径再交给上层。
            const url = buildNoteAssetUrl(baseApi, response.data);
            const fileName = response.data.split(/[\\/]/).pop() || 'image';
            /*
             * 上传是异步的,等回调跑完时编辑器可能已经失焦、光标也跑掉了。
             * Vditor 在发起上传时把光标位置存进了 `upload.range`,默认的
             * success 回调会用 `setSelectionFocus` 把它恢复回去 —— 自定义
             * 回调得自己做这一步,否则图片会插到别处(或者干脆插不进去)。
             */
            const range = editor?.vditor?.upload?.range;
            if (range) {
              editorElement.focus();
              const selection = window.getSelection();
              selection?.removeAllRanges();
              selection?.addRange(range);
            }
            editor?.insertValue(`![${fileName}](${url})`);
          } catch (error) {
            console.error('[Vditor] Upload error:', error);
          }
        },
        error: (responseText: string) => {
          const editor = vditorRef.current;
          editor?.vditor?.tip.hide();
          console.error('[Vditor] Upload failed:', responseText);
          // 没有作者撰写的文案可展示(i18n 词条里没有这条),把后端返回的
          // 状态片段透给用户 —— 至少能看出是 401 还是 404。
          const detail = (responseText || '').trim().slice(0, 120);
          if (detail) editor?.vditor?.tip.show(detail);
        },
      },
      input: (newValue: string) => {
        // 上层拿到的是**正文形态**(相对路径);编辑器 DOM 里留的是完整 URL。
        const collapsed = collapseNoteAssetPaths(newValue);
        lastEmittedRef.current = collapsed;
        onChangeRef.current(collapsed);
      },
      blur: (newValue: string) => {
        // Vditor invokes `blur` with the current Markdown, not the
        // wysiwyg HTML — the hook works off the HTML it already cached
        // in `valueRef`, but we forward the latest content so callers
        // get a fresh read anyway.
        const collapsed = collapseNoteAssetPaths(valueRef.current || newValue);
        lastEmittedRef.current = collapsed;
        onBlurRef.current?.(collapsed);
      },
    });
    vditorRef.current = vditor;

    return () => {
      // Flush the title commit before destroying so switching notes or
      // closing the panel doesn't lose the last edit.
      onBlurRef.current?.(valueRef.current);
      if (vditor.vditor) {
        vditor.destroy();
      }
      vditorRef.current = null;
      readyRef.current = false;
      if (leaveDebounceRef.current) {
        clearTimeout(leaveDebounceRef.current);
        leaveDebounceRef.current = null;
      }
    };
  }, []);

  // Listen for cursor leaving the first line via native selectionchange.
  // Vditor's built-in `select` callback only fires when the user has
  // actually selected text (selectText.trim() !== ''), so clicking to
  // move the caret or using arrow keys never triggers it.
  useEffect(() => {
    const handler = () => {
      const editorEl = document.getElementById(containerId);
      if (!editorEl) return;
      const selection = window.getSelection();
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      /*
       * 选区上报 —— 只有落在编辑器里、且确实有内容的选区才算数（用户在别处
       * 划的选词与帮写无关）。Range 要 clone：活的 Range 会跟着用户的输入
       * 变化，存快照才能在回填时恢复原位置。
       *
       * **空选区（折叠的光标 / 打字逐键触发）上报 `null`** —— 不能上报
       * `{ text: '', range }`：那会让「AI 帮写」以为引用还在，发送时把空
       * 字符串当选区。与「移出编辑器」同义，都是「没有引用」。
       */
      const reported =
        range && editorEl.contains(range.startContainer) && range.toString()
          ? { text: range.toString(), range: range.cloneRange() }
          : null;
      /*
       * 去重 —— 用户每敲一键 selectionchange 都会以折叠空选区触发，不筛
       * 的话面板会跟着逐键重渲染。首报（null ↔ 非 null 互换）必须回调。
       */
      const prev = selectionRef.current;
      const same =
        prev && reported && prev.range && reported.range
          ? prev.text === reported.text &&
            prev.range.startContainer === reported.range.startContainer &&
            prev.range.endContainer === reported.range.endContainer &&
            prev.range.startOffset === reported.range.startOffset &&
            prev.range.endOffset === reported.range.endOffset
          : prev === reported;
      if (!same) {
        selectionRef.current = reported;
        onSelectionChangeRef.current?.(reported);
      }

      if (!range) return;
      const firstBlock = editorEl.querySelector<HTMLElement>('.vditor-reset > :first-child');
      if (!firstBlock) return;
      const isInFirst = firstBlock.contains(range.startContainer);

      if (wasInFirstBlockRef.current && !isInFirst) {
        // Grab the current Markdown straight from Vditor so the title
        // sync doesn't depend on the debounced `input` callback having
        // already written the latest content to lastContentRef.
        let currentContent = '';
        if (readyRef.current) {
          try {
            currentContent = vditorRef.current?.getValue() ?? '';
          } catch {
            // getValue() throws before lute finishes loading — safe to ignore.
          }
        }
        if (leaveDebounceRef.current) clearTimeout(leaveDebounceRef.current);
        leaveDebounceRef.current = setTimeout(() => {
          onLeaveFirstLineRef.current?.(currentContent);
        }, 200);
      }
      wasInFirstBlockRef.current = isInFirst;
    };

    document.addEventListener('selectionchange', handler);
    return () => {
      document.removeEventListener('selectionchange', handler);
      if (leaveDebounceRef.current) {
        clearTimeout(leaveDebounceRef.current);
        leaveDebounceRef.current = null;
      }
    };
  }, [containerId]);

  /*
   * 工具栏的悬停提示框:按按钮在工具栏**可见区域**里的位置,决定显示在按钮
   * 左边还是右边。
   *
   * 提示框是 Vditor 的 CSS 伪元素(挂在按钮上),而工具栏是横向滚动的容器 ——
   * 一律朝右显示的话,靠右边的按钮的提示框会被工具栏的可见边缘裁掉。
   * 悬停时量一下:放右边会不会超出可见区域,超了就翻到左边(样式见
   * `NotesPage.module.css` 里的 `.notes-tip-left`)。
   */
  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;
    const handleMouseOver = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const tip = target?.closest?.('.vditor-tooltipped') as HTMLElement | null;
      container.querySelectorAll('.notes-tip-left').forEach((el) => el.classList.remove('notes-tip-left'));
      if (!tip) return;
      const toolbar = tip.closest('.vditor-toolbar');
      if (!toolbar) return;
      const visibleRight = toolbar.getBoundingClientRect().right;
      const tipRight = tip.getBoundingClientRect().right;
      const label = tip.getAttribute('aria-label') ?? '';
      if (tipRight + estimateTipWidth(label) > visibleRight) {
        tip.classList.add('notes-tip-left');
      }
    };
    container.addEventListener('mouseover', handleMouseOver);
    return () => container.removeEventListener('mouseover', handleMouseOver);
  }, [containerId]);

  useEffect(() => {
    const vditor = vditorRef.current;
    if (!readyRef.current || !vditor?.vditor) return;
    // 上层回传的就是我们刚发出去的内容 —— 再写回去会变成
    // setValue → input → onChange → setValue 的死循环。
    if (value === lastEmittedRef.current) return;
    // 连续空行先收一道 —— 界面上是一排删不掉的空段落（见 collapseBlankLines）。
    // 放在展开图片路径**之后**：先收空行再展开，展开出来的 URL 里不会有
    // 换行，两条互不干扰；反过来则可能把 URL 里的内容当成空行处理。
    const expanded = collapseBlankLines(expandNoteAssetPaths(value, baseApi));
    if (vditor.getValue() !== expanded) {
      vditor.setValue(expanded);
    }
  }, [value, baseApi]);

  useEffect(() => {
    const vditor = vditorRef.current;
    if (vditor?.vditor) {
      vditor.setTheme(theme === 'dark' ? 'dark' : 'classic');
    }
  }, [theme]);

  useImperativeHandle(
    ref,
    () => ({
      getSelection: () => selectionRef.current,
      replaceRange: (range: Range, html: string) => {
        const vditor = vditorRef.current;
        // lute 没加载完时 setValue/updateValue 会抛 —— 守门（与 readyRef 同源）。
        if (!vditor?.vditor || !readyRef.current) return false;
        // Range 必须属于本编辑器 —— 孤儿 Range（内容被删）或别的容器的
        // Range 都会让替换落错位置，直接拒绝。
        const container = document.getElementById(containerId);
        if (!container || !container.contains(range.startContainer) || !container.contains(range.endContainer)) {
          return false;
        }
        try {
          const selection = window.getSelection();
          if (!selection) return false;
          /*
           * 先 focus 再设选区 —— 聚焦会把选区挪走（光标落到编辑器里），
           * 反过来（先设选区后 focus）在部分浏览器里会把刚设好的选区冲掉。
           */
          vditor.focus();
          selection.removeAllRanges();
          selection.addRange(range);
          // updateValue 走 execCommand('insertHTML') —— 替换掉当前选区。
          vditor.updateValue(html);
          // 回写的是**正文形态**（图片相对路径）—— 见 toNoteMarkdownFromEditor。
          cleanupEmptyParagraphs(vditor, (markdown) => {
            lastEmittedRef.current = markdown;
            return markdown;
          });
          return true;
        } catch (error) {
          console.error('[Vditor] replaceRange failed:', error);
          return false;
        }
      },
      insertAfterRange: (range: Range | null, html: string) => {
        const vditor = vditorRef.current;
        if (!vditor?.vditor || !readyRef.current) return false;
        // range 为 null 时插到当前光标处，无需校验归属；否则同样要求
        // Range 活在本编辑器里。
        if (range) {
          const container = document.getElementById(containerId);
          if (!container || !container.contains(range.startContainer) || !container.contains(range.endContainer)) {
            return false;
          }
        }
        try {
          const selection = window.getSelection();
          if (!selection) return false;
          // 先 focus —— 聚焦会挪动选区，得排在设选区之前（见 replaceRange）。
          vditor.focus();
          if (range) {
            selection.removeAllRanges();
            // 折叠到当前块末尾 —— 内容落在这一块下面，而不是块中间。
            selection.addRange(collapseToBlockEnd(range));
          }
          /*
           * 必须走 execCommand('insertHTML')，不能用 vditor.insertValue ——
           * 后者是裸 DOM 插入（内部是 range.insertNode(content.cloneNode)）：
           * 插入点是段落内部的文本节点，AI 的块级 HTML（<div><p>…</p></div>）
           * 被塞进 <p> 里 → 非法嵌套 → Vditor 序列化时把内容丢掉 →
           * 编辑器只剩一个空段落。
           *
           * execCommand 走浏览器的 HTML 解析器，遇到块级标签会先把打开的
           * <p> 关掉，块内容变成兄弟节点 —— 结构合法，Vditor 能正常序列化。
           * 与 replaceRange 用的 vditor.updateValue 是同一套机制
           * （updateValue 内部同样是 execCommand('insertHTML')）。
           *
           * 另外 execCommand 会触发 contenteditable 上的原生 input 事件 →
           * Vditor 自己的监听 → options.input(markdown) → 我们的 onChange →
           * 笔记内容被保存，不用再手动回写。
           */
          const inserted = document.execCommand('insertHTML', false, html);
          if (!inserted) return false;
          // 同 replaceRange：插入点切口可能留下空段落，收敛掉。
          // 回写的是**正文形态**（图片相对路径）—— 见 toNoteMarkdownFromEditor。
          cleanupEmptyParagraphs(vditor, (markdown) => {
            lastEmittedRef.current = markdown;
            return markdown;
          });
          return true;
        } catch (error) {
          console.error('[Vditor] insertAfterRange failed:', error);
          return false;
        }
      },
      getRoot: () => {
        const vditor = vditorRef.current;
        // lute 没加载完时 `vditor.vditor` 还没有值（组件里多处都用这个判据守门）。
        if (!vditor?.vditor || !readyRef.current) return null;
        return (
          (vditor.vditor.element.querySelector('.vditor-reset') as HTMLElement | null) ??
          // 兜底：容器自己就是编辑区（Vditor 某些布局下 `.vditor-reset`
          // 与 `vditor.vditor.element` 是同一个节点）。
          (vditor.vditor.element.classList.contains('vditor-reset') ? (vditor.vditor.element as HTMLElement) : null)
        );
      },
    }),
    [containerId]
  );

  return <div id={containerId} className='h-full w-full' />;
});

VditorEditor.displayName = 'VditorEditor';

export default VditorEditor;
