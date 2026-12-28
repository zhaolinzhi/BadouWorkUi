/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记编辑器(Vditor)的图片上传与路径映射回归测试。
 *
 * 现在的约定:
 * - 上传打到 `${baseApi}/notes/{noteId}/assets`,成功后拿回**正文相对路径**;
 * - 编辑器 DOM 里放的是完整 URL(渲染要能取到图),保存前再换回相对路径。
 *
 * 踩过的坑:微应用拿到的 `baseApi` 在 Electron 下曾经是相对路径 `/api`,
 * Vditor 的 XHR 就把 `POST /api/fs/upload` 打到了 renderer 自己的源
 * (dev 下是 Vite dev server → 404),粘贴的图永远传不上去。
 * 修法在 shell 侧(`MicroAppHost` 给绝对地址),这里锁住「上传地址必须
 * 由 ctx.baseApi 拼出来」,以及成功后图片确实被插进编辑器。
 */
import React from 'react';
import {
  cleanupEmptyParagraphs,
  collapseBlankLines,
  collapseEmptyParagraphs,
  toNoteMarkdownFromEditor,
} from '../VditorEditor';
import { describe, expect, it, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';

/**
 * jsdom 没有实现 document.execCommand —— 连这个属性都不存在
 * （`vi.spyOn` 会报 "property is not defined"），所以先 defineProperty 挂上
 * mock 再断言调用。成功路径默认返回 true。
 */
const execCommandSpy = vi.hoisted(() => vi.fn().mockReturnValue(true));

/** Vditor 的 upload 配置 —— 只列本组用例关心的字段。 */
type VditorUploadOptions = {
  url: string;
  fieldName: string;
  headers: Record<string, string>;
  success: (editorElement: HTMLElement, responseText: string) => Promise<void>;
  error: (responseText: string) => void;
};

/*
 * mock 出来的 Vditor 选项 —— 两边关心的字段都在这儿：
 * - 图片上传那组用例断言 upload.url / headers / success；
 * - 「AI 帮写」回填那组用例断言 updateValue / focus / insertValue 被调用；
 * - 资源路径那组用例断言 value 与 input 回调。
 */
type VditorOptions = {
  upload: VditorUploadOptions;
  value: string;
  input: (value: string) => void;
  after?: () => void;
};

const { captured, tipShow, tipHide, insertValue, updateValue, focus, setValue, getValueValue } = vi.hoisted(() => ({
  captured: [] as VditorOptions[],
  tipShow: vi.fn(),
  tipHide: vi.fn(),
  insertValue: vi.fn(),
  updateValue: vi.fn(),
  focus: vi.fn(),
  setValue: vi.fn(),
  /** getValue() 返回什么 —— 用例可以改成「编辑器里有一段内容」。 */
  getValueValue: { current: '' },
}));

vi.mock('vditor', () => {
  class VditorMock {
    options: VditorOptions;
    /*
     * `vditor.element` + `.vditor-reset` —— 组件靠它找编辑区
     * （`vditor.vditor.element.querySelector('.vditor-reset')`）。
     * 真实 Vditor 会把 `.vditor-reset` 放在容器里，mock 得有同样的结构，
     * 「收敛空段落」那条路径才跑得到。
     */
    vditor = {
      tip: { show: tipShow, hide: tipHide },
      upload: {} as Record<string, unknown>,
      // 真实 Vditor 的 `element` 就是那个容器元素（HTMLElement）。
      element: document.createElement('div') as HTMLElement,
    };
    insertValue = insertValue;
    /*
     * updateValue 要**真的改 DOM** —— 组件的「收敛空段落」逻辑是拿
     * 收敛前后的 `getValue()` 比对：DOM 不变就永远相等，回写那条路径
     * 根本不触发，测不到任何东西。
     *
     * 这里模拟浏览器的行为：把当前选区覆盖的内容替换掉，并按新内容重建
     * 段落（含空段落 —— 收敛要处理的对象）。
     */
    updateValue = (html: string) => {
      updateValue(html);
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      const container = range.startContainer.parentElement;
      if (!container) return;
      container.innerHTML = html;
      // 不覆盖 getValueValue —— 收敛要比对「收敛前后」的取值，
      // 覆盖掉就永远相等、回写那条路径永远不触发。
    };
    focus = focus;
    setTheme = vi.fn();
    /*
     * getValue 从**编辑区 DOM** 读 —— 真实 Vditor 就是这么做的。
     * 恒返回常量的话，「收敛前后比对」永远相等，回写那条路径永远不触发。
     */
    getValue = () => {
      const reset = this.vditor.element.querySelector('.vditor-reset');
      if (!reset) return getValueValue.current;
      /*
       * 空段落要贡献**空行** —— 真实 Vditor 序列化 markdown 时就是这样的
       * （连续空段落 → 连续空行）。只读 textContent 的话收敛前后完全相等，
       * 「收敛并回写」那条路径就永远不触发。
       */
      const parts: string[] = [];
      for (const child of Array.from(reset.children)) {
        const text = child.textContent?.trim();
        parts.push(text ? text : '');
      }
      return parts.join('\n\n');
    };
    setValue = setValue;
    constructor(id: string, options: VditorOptions) {
      this.options = options;
      captured.push(options);
      /*
       * 真实 Vditor 会**接管**传进来的容器（`document.getElementById(id)`），
       * 把编辑区 `.vditor-reset` 放进去。mock 照做 —— 这样 Range、编辑区、
       * 组件容器是同一个元素树，「收敛空段落」与「Range 归属校验」才跑得到。
       */
      const host = document.getElementById(id);
      if (host) {
        this.vditor.element = host;
        const reset = document.createElement('div');
        reset.className = 'vditor-reset';
        host.appendChild(reset);
      }
      // 真实的 Vditor 在 lute 加载完后才调 `after`(异步) —— 组件靠它把
      // readyRef 置真。这里用微任务模拟异步,否则组件的 `after` 回调还在
      // 引用尚未初始化的 `vditor` 常量(TDZ)。
      queueMicrotask(() => options.after?.());
    }
    destroy() {
      /* noop */
    }
  }
  return { default: VditorMock };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) => (typeof opts?.defaultValue === 'string' ? opts.defaultValue : k),
  }),
}));

import VditorEditor, { type VditorEditorHandle } from '../VditorEditor';
import { AppContext } from '../../AppContext';
import type { MicroAppProps } from '@renderer/micro-app/types';

const BASE_API = 'http://127.0.0.1:50548/api';
const NOTE_ID = 'nt_0192f3a4-1111-2222-3333-444455556666';
const FILE = `${'a'.repeat(32)}.png`;
const REL = `assets/${NOTE_ID}/${FILE}`;

const context = {
  token: 'test-token',
  userInfo: { id: 'u1', username: 'dev', permissions: [], tenantId: '' },
  systemCode: 'aionui',
  baseApi: BASE_API,
  shellVersion: '0.0.0',
  theme: 'light',
  locale: 'zh-CN',
  isMobile: false,
  on: () => () => {},
  emit: () => {},
  navigate: () => {},
  navigateExternal: () => {},
} as unknown as MicroAppProps;

const renderEditor = (value = '') =>
  render(
    <AppContext.Provider value={context}>
      <VditorEditor noteId={NOTE_ID} value={value} onChange={() => {}} theme='light' />
    </AppContext.Provider>
  );

/** 渲染带 ref 的编辑器,返回句柄与 RTL 管理的容器(卸载时自动清理)。 */
const renderEditorWithHandle = () => {
  const handleRef = React.createRef<VditorEditorHandle>();
  const view = render(
    <AppContext.Provider value={context}>
      <VditorEditor ref={handleRef} noteId={NOTE_ID} value='' onChange={() => {}} theme='light' />
    </AppContext.Provider>
  );
  return { handleRef, container: view.container };
};

/** 在编辑器容器里造一个 <p>,把当前选区对准它并派发 selectionchange。 */
const selectInsideEditor = (container: HTMLElement, text: string) => {
  // 组件只渲染一个根 div,选区必须落在它里面才算数。
  const editorEl = container.firstElementChild as HTMLElement;
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  editorEl.appendChild(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  return range;
};

/** 冲一次微任务,让 mock 的 after(queueMicrotask 异步调)把 readyRef 置真。 */
const flushReadiness = async () => {
  await act(async () => {});
};

describe('VditorEditor 图片上传与路径映射', () => {
  beforeEach(() => {
    captured.length = 0;
    vi.clearAllMocks();
    getValueValue.current = '';
  });

  it('上传地址指向笔记图片接口', async () => {
    renderEditor();
    await waitFor(() => expect(captured.length).toBe(1));

    const upload = captured[0].upload;
    expect(upload.url).toBe(`${BASE_API}/notes/${NOTE_ID}/assets`);
    expect(upload.fieldName).toBe('file');
    expect(upload.headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('上传成功后按相对路径插图,不再去换 base64', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderEditor();
    await waitFor(() => expect(captured.length).toBe(1));

    const upload = captured[0].upload;
    await upload.success(document.createElement('div'), JSON.stringify({ success: true, data: REL }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(insertValue).toHaveBeenCalledWith(`![${FILE}](${BASE_API}/notes/${REL})`);
    // 「上传中...」的提示由 Vditor 自己弹,自定义 success 回调要负责收起
    expect(tipHide).toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('上传失败时收起提示并把后端返回的状态片段透出来', () => {
    renderEditor();
    const upload = captured[0].upload;
    upload.error('404 Not Found');

    expect(tipHide).toHaveBeenCalled();
    expect(tipShow).toHaveBeenCalledWith('404 Not Found');
  });

  it('编辑器里存的是完整 URL,交给上层的是相对路径', async () => {
    const onChange = vi.fn();
    render(
      <AppContext.Provider value={context}>
        <VditorEditor noteId={NOTE_ID} value='' onChange={onChange} theme='light' />
      </AppContext.Provider>
    );
    await waitFor(() => expect(captured.length).toBe(1));

    captured[0].input(`![截图](${BASE_API}/notes/${REL})`);
    expect(onChange).toHaveBeenCalledWith(`![截图](${REL})`);
  });

  it('初始正文里的相对路径会被展开成完整 URL 交给编辑器', async () => {
    renderEditor(`![截图](${REL})`);
    await waitFor(() => expect(captured.length).toBe(1));
    expect(captured[0].value).toBe(`![截图](${BASE_API}/notes/${REL})`);
    // 展开后的值也要真的写进编辑器(否则图裂)。
    await waitFor(() => expect(setValue).toHaveBeenCalledWith(`![截图](${BASE_API}/notes/${REL})`));
  });

  it('自己刚发出的内容不会被再写回编辑器(防 setValue 死循环)', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <AppContext.Provider value={context}>
        <VditorEditor noteId={NOTE_ID} value='' onChange={onChange} theme='light' />
      </AppContext.Provider>
    );
    await waitFor(() => expect(captured.length).toBe(1));
    // 让 mock 的 `after` 微任务跑完(`readyRef` 打开、`after` 里的 setValue 落地)。
    await act(async () => {});

    // 编辑器里是完整 URL,发出去的是相对路径。
    captured[0].input(`![截图](${BASE_API}/notes/${REL})`);
    const emitted = onChange.mock.calls[0][0] as string;
    expect(emitted).toBe(`![截图](${REL})`);

    // 上层把同一份内容回传 —— 这是我们自己的回声,不能再 setValue,
    // 否则就是 setValue → input → onChange → setValue 的死循环。
    setValue.mockClear();
    rerender(
      <AppContext.Provider value={context}>
        <VditorEditor noteId={NOTE_ID} value={emitted} onChange={onChange} theme='light' />
      </AppContext.Provider>
    );
    await act(async () => {});
    expect(setValue).not.toHaveBeenCalled();
  });

  it('外部改了正文(笔记 MCP 改的后端那一份)—— 编辑器跟着刷新', async () => {
    const { rerender } = render(
      <AppContext.Provider value={context}>
        <VditorEditor noteId={NOTE_ID} value='旧正文' onChange={() => {}} theme='light' />
      </AppContext.Provider>
    );
    await waitFor(() => expect(captured.length).toBe(1));
    await act(async () => {});

    // 后端那一份被改了(笔记 MCP 的 note_update)—— 上层重新拉回来,value 变了。
    setValue.mockClear();
    rerender(
      <AppContext.Provider value={context}>
        <VditorEditor noteId={NOTE_ID} value='新正文' onChange={() => {}} theme='light' />
      </AppContext.Provider>
    );
    await act(async () => {});

    expect(setValue).toHaveBeenCalledWith('新正文');
  });
});

describe('VditorEditor 选区上报与回填句柄', () => {
  beforeAll(() => {
    // jsdom 没实现 execCommand —— 挂上 mock，让「插入下方」的成功路径可断言。
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: execCommandSpy,
    });
  });

  afterAll(() => {
    // 摘掉 stub，别把 mock 留给同文件其它 describe 或后续文件。
    Reflect.deleteProperty(document, 'execCommand');
  });

  beforeEach(() => {
    captured.length = 0;
    vi.clearAllMocks();
    execCommandSpy.mockReturnValue(true);
    window.getSelection()?.removeAllRanges();
  });

  it('选区变化时上报选中的文字与 Range', async () => {
    const onSelectionChange = vi.fn();
    const { container } = render(
      <AppContext.Provider value={context}>
        <VditorEditor
          noteId={NOTE_ID}
          value=''
          onChange={vi.fn()}
          theme='light'
          onSelectionChange={onSelectionChange}
        />
      </AppContext.Provider>
    );

    selectInsideEditor(container, '被选中的文字');

    await waitFor(() => {
      expect(onSelectionChange).toHaveBeenCalled();
    });
    const payload = onSelectionChange.mock.calls.at(-1)?.[0] as { text: string; range: Range | null } | null;
    expect(payload?.text).toContain('被选中的文字');
    expect(payload?.range).toBeTruthy();
  });

  it('选区从编辑器里移出去时上报 null(首报 null 不回调)', async () => {
    const onSelectionChange = vi.fn();
    const { container } = render(
      <AppContext.Provider value={context}>
        <VditorEditor
          noteId={NOTE_ID}
          value=''
          onChange={vi.fn()}
          theme='light'
          onSelectionChange={onSelectionChange}
        />
      </AppContext.Provider>
    );

    // 初始 selectionRef 就是 null,编辑器外的选区等于「无变化」——去重后
    // 不该回调;面板本来就知道现在没有选区。
    const outside = document.createElement('p');
    outside.textContent = '编辑器之外的文字';
    // 挂在 render 返回的 container 里(编辑器根之外) —— RTL 卸载时自动清理,
    // 不会污染 document.body。
    container.appendChild(outside);
    const outsideRange = document.createRange();
    outsideRange.selectNodeContents(outside);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(outsideRange);
    document.dispatchEvent(new Event('selectionchange'));
    expect(onSelectionChange).not.toHaveBeenCalled();

    // 先在编辑器里选中,再移出去 —— null ↔ 非 null 互换必须上报。
    selectInsideEditor(container, '被选中的文字');
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledTimes(1));

    selection?.removeAllRanges();
    selection?.addRange(outsideRange);
    document.dispatchEvent(new Event('selectionchange'));
    expect(onSelectionChange).toHaveBeenCalledTimes(2);
    expect(onSelectionChange.mock.calls[1]?.[0]).toBeNull();
  });

  it('同一选区重复触发不重复上报', async () => {
    const onSelectionChange = vi.fn();
    const { container } = render(
      <AppContext.Provider value={context}>
        <VditorEditor
          noteId={NOTE_ID}
          value=''
          onChange={vi.fn()}
          theme='light'
          onSelectionChange={onSelectionChange}
        />
      </AppContext.Provider>
    );

    selectInsideEditor(container, '被选中的文字');
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledTimes(1));

    // 边界完全相同的选区再触发两次 —— 面板不该跟着逐次重渲染。
    document.dispatchEvent(new Event('selectionchange'));
    document.dispatchEvent(new Event('selectionchange'));
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
  });

  it('选区折叠成空(如点击/打字)时上报 null 而不是空文本选区', async () => {
    const onSelectionChange = vi.fn();
    const { container } = render(
      <AppContext.Provider value={context}>
        <VditorEditor
          noteId={NOTE_ID}
          value=''
          onChange={vi.fn()}
          theme='light'
          onSelectionChange={onSelectionChange}
        />
      </AppContext.Provider>
    );

    const range = selectInsideEditor(container, '被选中的文字');
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledTimes(1));

    // 用户点进输入框打字 → 选区折叠在编辑器内、toString() 为空串。
    // 必须上报 null（「没有引用」），不能上报 { text: '', range }。
    const collapsed = range.cloneRange();
    collapsed.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(collapsed);
    document.dispatchEvent(new Event('selectionchange'));

    expect(onSelectionChange).toHaveBeenCalledTimes(2);
    expect(onSelectionChange.mock.calls[1]?.[0]).toBeNull();
  });

  it('编辑器未就绪时句柄方法直接返回 false', () => {
    const { handleRef, container } = renderEditorWithHandle();
    // ref 在 commit 阶段就已挂上,但 mock 的 after 走 queueMicrotask,
    // 此刻同步代码里 readyRef 还是 false。
    expect(handleRef.current).toBeTruthy();
    // Range 必须是编辑器容器内的合法 Range —— 这样唯一能拒绝它的就是
    // readyRef 守卫(用 detached Range 的话 contains 校验也会拒,测不出守卫)。
    const range = document.createRange();
    range.selectNodeContents(container.firstElementChild as HTMLElement);
    expect(handleRef.current?.replaceRange(range, '<p>x</p>')).toBe(false);
    expect(handleRef.current?.insertAfterRange(range, '<p>x</p>')).toBe(false);
    expect(updateValue).not.toHaveBeenCalled();
    expect(insertValue).not.toHaveBeenCalled();
    expect(execCommandSpy).not.toHaveBeenCalled();
  });

  it('孤儿 Range(不在文档里)时句柄返回 false', async () => {
    const { handleRef } = renderEditorWithHandle();
    await flushReadiness();

    // detached div 没挂进 DOM —— Range 是孤儿,必须被拒绝。
    const detached = document.createElement('div');
    detached.textContent = '已脱离文档';
    const range = document.createRange();
    range.selectNodeContents(detached);
    expect(handleRef.current?.replaceRange(range, '<p>x</p>')).toBe(false);
    expect(handleRef.current?.insertAfterRange(range, '<p>x</p>')).toBe(false);
    expect(updateValue).not.toHaveBeenCalled();
    expect(insertValue).not.toHaveBeenCalled();
    expect(execCommandSpy).not.toHaveBeenCalled();
  });

  it('就绪后 replaceRange 用 HTML 替换选区内容', async () => {
    const { handleRef, container } = renderEditorWithHandle();
    await flushReadiness();

    const range = selectInsideEditor(container, '被选中的文字');
    expect(handleRef.current?.replaceRange(range, '<p>替换后的内容</p>')).toBe(true);
    expect(updateValue).toHaveBeenCalledWith('<p>替换后的内容</p>');
  });

  it('就绪后 insertAfterRange 用 execCommand insertHTML 插入块级 HTML', async () => {
    const { handleRef, container } = renderEditorWithHandle();
    await flushReadiness();

    const range = selectInsideEditor(container, '被选中的文字');
    // 块级 HTML —— 正是「裸 DOM 插入会丢内容」的那种形状。
    const html = '<div><p>插入的内容</p></div>';
    expect(handleRef.current?.insertAfterRange(range, html)).toBe(true);
    // 必须走 execCommand('insertHTML') —— 与 replaceRange 用的 updateValue 同一套
    // 浏览器解析机制；vditor.insertValue 的裸 DOM 插入会把块级内容塞进 <p> 里丢掉。
    expect(execCommandSpy).toHaveBeenCalledWith('insertHTML', false, html);
    expect(insertValue).not.toHaveBeenCalled();
  });

  it('execCommand 返回 false 时 insertAfterRange 返回 false（面板据此弹错误提示）', async () => {
    const { handleRef, container } = renderEditorWithHandle();
    await flushReadiness();

    execCommandSpy.mockReturnValue(false);
    const range = selectInsideEditor(container, '被选中的文字');
    expect(handleRef.current?.insertAfterRange(range, '<div><p>插入的内容</p></div>')).toBe(false);
  });

  /*
   * 回填（替换 / 插入）之后会「收敛空段落并回写干净内容」—— 那份回写内容
   * 是从 `getValue()` 拿的，而编辑器里**图片是完整 URL**。
   * 交给上层之前必须换回**正文形态**（相对路径），否则笔记里存下的是
   * `http://…/assets/…`，正文与编辑器来回转换就对不上了。
   */
  it('编辑器形态转正文形态 —— 图片换回相对路径', () => {
    // 编辑器 DOM 里图片是完整 URL。
    const editorForm = `![截图](${BASE_API}/notes/${REL})\n\n正文`;
    expect(toNoteMarkdownFromEditor(editorForm)).toBe(`![截图](${REL})\n\n正文`);
  });

  it('收敛后回写的是正文形态 —— 图片相对路径,不是编辑器里的完整 URL', () => {
    /*
     * 收敛空段落之后要把内容回写给上层。那份内容取自 `getValue()`，
     * 是**编辑器形态**（图片是完整 URL）—— 必须换回**正文形态**再交出去，
     * 否则笔记里存下的是 `http://…/assets/…`，正文与编辑器对不上。
     */
    const onChanged = vi.fn();
    const reset = document.createElement('div');
    reset.className = 'vditor-reset';
    // 两个连续空段落 —— 收敛会把第二个删掉，DOM 变了才会回写。
    const empty1 = document.createElement('p');
    empty1.innerHTML = '<br>';
    const empty2 = document.createElement('p');
    empty2.innerHTML = '<br>';
    const content = document.createElement('p');
    content.textContent = `![截图](${BASE_API}/notes/${REL})`;
    reset.append(content, empty1, empty2);

    const element = document.createElement('div');
    element.appendChild(reset);

    const withImage = `![截图](${BASE_API}/notes/${REL})`;
    const vditor = {
      vditor: { element },
      // 收敛前：图片 + 两个空段落 → 序列化出连续空行；
      // 收敛后：只剩图片 → 空行没了。两者不同 → 触发回写。
      getValue: () => (reset.querySelectorAll('p').length === 3 ? `${withImage}\n\n\n\n` : withImage),
    } as unknown as Parameters<typeof cleanupEmptyParagraphs>[0];

    cleanupEmptyParagraphs(vditor, onChanged);

    expect(onChanged).toHaveBeenCalledTimes(1);
    const emitted = String(onChanged.mock.calls[0][0]);
    // 图片换成了相对路径。
    expect(emitted).toContain(REL);
    expect(emitted).not.toContain(BASE_API);
  });

  it('getSelection 返回最近一次上报的选区', async () => {
    const { handleRef, container } = renderEditorWithHandle();
    await flushReadiness();

    selectInsideEditor(container, '被选中的文字');
    const selection = handleRef.current?.getSelection();
    expect(selection?.text).toContain('被选中的文字');
    expect(selection?.range).toBeTruthy();
  });
  describe('markdown 连续空行收敛', () => {
    it('连续空行收成一个 —— 编辑器里那是一排删不掉的空段落', () => {
      // 11 行空行 = 12 个换行
      const dirty = '# 标题\n' + '\n'.repeat(12) + '正文';
      const clean = collapseBlankLines(dirty);

      expect(clean).toBe('# 标题\n\n正文');
      // 收敛后只有一个空行段
      expect(clean.match(/\n{3,}/g)).toBeNull();
    });

    it('本来就只有一个空行的不动', () => {
      const md = '# 标题\n\n正文\n\n## 小节';
      expect(collapseBlankLines(md)).toBe(md);
    });

    it('正文里的换行（单换行）不受影响', () => {
      const md = '第一行\n第二行';
      expect(collapseBlankLines(md)).toBe(md);
    });

    it('代码块里的空行一个不动 —— 那是代码的一部分', () => {
      // 代码块里的空行是有意义的（语句之间的视觉分隔）。无差别压掉它
      // 就是悄悄改用户的代码 —— Vditor 自己会原样保留它们。
      const md = '正文\n\n```js\nconst a = 1;\n\n\nconst b = 2;\n```\n\n结尾';
      expect(collapseBlankLines(md)).toBe(md);
    });

    it('代码块外面照旧收敛', () => {
      const md = '正文\n' + '\n'.repeat(12) + '```js\nconst a = 1;\n```\n结尾';
      expect(collapseBlankLines(md)).toBe('正文\n\n```js\nconst a = 1;\n```\n结尾');
    });

    it('没闭合的代码块不会误伤后面的内容', () => {
      // 用户敲了 ``` 还没补回来 —— 保守一点：把后面当成代码原样留着，
      // 顶多少留几个空行，不会把代码吃掉。
      const md = '正文\n```js\nconst a = 1;\n' + '\n'.repeat(6) + 'const b = 2;';
      expect(collapseBlankLines(md)).toBe(md);
    });
  });

  describe('连续空段落收敛', () => {
    const makeRoot = (html: string): HTMLElement => {
      const root = document.createElement('div');
      root.innerHTML = html;
      return root;
    };

    it('连续空段落只留一个 —— 替换切口留下的空白被收掉', () => {
      const root = makeRoot('<p>第一段</p><p><br></p><p><br></p><p><br></p><p>正文</p>');
      collapseEmptyParagraphs(root);

      // 5 个块（第一段 + 3 个空 + 正文）→ 3 个
      expect(root.querySelectorAll('p').length).toBe(3);
      expect(root.textContent).toBe('第一段正文');
    });

    it('有内容的段落不动', () => {
      const root = makeRoot('<p>第一段</p><p><br></p><p>正文</p>');
      collapseEmptyParagraphs(root);

      expect(root.querySelectorAll('p').length).toBe(3);
    });

    it('含图片的「空」段落不算空', () => {
      const root = makeRoot('<p><br></p><p><img></p><p><br></p>');
      collapseEmptyParagraphs(root);

      expect(root.querySelectorAll('p').length).toBe(3);
    });

    it('单个空段落保留（分段需要它）', () => {
      const root = makeRoot('<p>第一段</p><p><br></p>');
      collapseEmptyParagraphs(root);

      expect(root.querySelectorAll('p').length).toBe(2);
    });
  });

  it('getRoot() 在 lute 未就绪时返回 null，就绪后返回编辑区节点', async () => {
    const handleRef = React.createRef<VditorEditorHandle>();
    const { rerender } = render(
      <AppContext.Provider value={context}>
        <VditorEditor ref={handleRef} noteId={NOTE_ID} value='' onChange={() => {}} theme='light' />
      </AppContext.Provider>
    );

    // 未就绪：lute 还没加载完，编辑区节点取不到（getValue/setValue 都会抛）。
    expect(handleRef.current?.getRoot()).toBeNull();

    // 触发 `after` 回调（组件靠它把 readyRef 置真）—— 之后能拿到节点。
    act(() => {
      for (const options of captured) options.after?.();
    });
    await waitFor(() => {
      expect(handleRef.current?.getRoot()?.classList.contains('vditor-reset')).toBe(true);
    });

    // 上层回传新正文 —— 编辑器重建过内容，句柄仍然指向同一个节点。
    rerender(
      <AppContext.Provider value={context}>
        <VditorEditor ref={handleRef} noteId={NOTE_ID} value='新正文' onChange={() => {}} theme='light' />
      </AppContext.Provider>
    );
    expect(handleRef.current?.getRoot()?.classList.contains('vditor-reset')).toBe(true);
  });
});
