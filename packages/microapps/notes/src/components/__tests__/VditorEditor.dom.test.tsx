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
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

/** Vditor 的 upload 配置 —— 只列本组用例关心的字段。 */
type VditorUploadOptions = {
  url: string;
  fieldName: string;
  headers: Record<string, string>;
  success: (editorElement: HTMLElement, responseText: string) => Promise<void>;
  error: (responseText: string) => void;
};

type VditorOptions = {
  upload: VditorUploadOptions;
  value: string;
  input: (value: string) => void;
  after?: () => void;
};

const { captured, tipShow, tipHide, insertValue, setValue } = vi.hoisted(() => ({
  captured: [] as VditorOptions[],
  tipShow: vi.fn(),
  tipHide: vi.fn(),
  insertValue: vi.fn(),
  setValue: vi.fn(),
}));

vi.mock('vditor', () => {
  class VditorMock {
    options: VditorOptions;
    vditor = { tip: { show: tipShow, hide: tipHide }, upload: {} as Record<string, unknown> };
    insertValue = insertValue;
    setTheme = vi.fn();
    getValue = () => '';
    setValue = setValue;
    constructor(_id: string, options: VditorOptions) {
      this.options = options;
      captured.push(options);
      // 真实的 Vditor 在 lute 加载完后才回调 `after`(异步)。这里用微任务模拟 ——
      // 同步回调会撞上组件里 `const vditor = new Vditor(...)` 的暂时性死区。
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

import VditorEditor from '../VditorEditor';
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

describe('VditorEditor 图片上传与路径映射', () => {
  beforeEach(() => {
    captured.length = 0;
    vi.clearAllMocks();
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
});
