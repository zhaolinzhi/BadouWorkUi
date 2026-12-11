/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 导出笔记到知识库 —— 导出前要把图片内联回去,文档才是自包含的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uploadNoteToKnowledgeBase } from '../knowledgeBases';

const BASE_API = 'http://127.0.0.1:50548/api';
const REL = `assets/nt_0192f3a4-1111-2222-3333-444455556666/${'a'.repeat(32)}.png`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uploadNoteToKnowledgeBase', () => {
  it('导出前把正文里的图片换成 data URL', async () => {
    /*
     * 回调要接住第二个参数（RequestInit）—— 下面要读 `call[1].body` 拿
     * FormData。只声明 `(url: string)` 的话，调用元组类型就是 `[url: string]`，
     * 读 `[1]` 会报「越界」。
     */
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (String(url).includes('/notes/assets/')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response(JSON.stringify({ hasOk: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await uploadNoteToKnowledgeBase({
      knowledgeBaseId: 'kb-1',
      token: 'test-token',
      fileName: 'note.md',
      markdown: `![截图](${REL})\n\n正文`,
      baseApi: BASE_API,
    });

    const uploadCall = fetchMock.mock.calls.find((call) => !String(call[0]).includes('/notes/assets/'));
    expect(uploadCall).toBeTruthy();
    const form = uploadCall?.[1]?.body as FormData;
    const text = await (form.get('attach') as Blob).text();
    expect(text).toContain('data:image/png;base64,AQID');
    expect(text).not.toContain(REL);
    expect(text).toContain('正文');
  });
});
