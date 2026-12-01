/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记图片的取回与内联(导出到知识库时用)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchNoteAssetDataUrl, inlineNoteAssetPaths } from '../noteAssets';

const BASE_API = 'http://127.0.0.1:50548/api';
const NOTE_ID = 'nt_0192f3a4-1111-2222-3333-444455556666';
const FILE = `${'a'.repeat(32)}.png`;
const REL = `assets/${NOTE_ID}/${FILE}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('noteAssets', () => {
  it('fetchNoteAssetDataUrl 把字节转成 data URL', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'Content-Type': 'image/png' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const dataUrl = await fetchNoteAssetDataUrl(BASE_API, REL);
    expect(fetchMock).toHaveBeenCalledWith(`${BASE_API}/notes/${REL}`);
    expect(dataUrl).toBe('data:image/png;base64,AQID');
  });

  it('fetchNoteAssetDataUrl 取不到时返回 null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) }))
    );
    await expect(fetchNoteAssetDataUrl(BASE_API, REL)).resolves.toBeNull();
  });

  it('inlineNoteAssetPaths 把图片换成 data URL,文档自包含', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: new Headers({ 'Content-Type': 'image/png' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const body = `![截图](${REL})\n\n正文`;
    const result = await inlineNoteAssetPaths(body, BASE_API);
    expect(result).toBe('![截图](data:image/png;base64,AQID)\n\n正文');
    // 同一张图只取一次。
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('inlineNoteAssetPaths 取不到图片时保留相对路径', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) }))
    );
    const body = `![截图](${REL})`;
    await expect(inlineNoteAssetPaths(body, BASE_API)).resolves.toBe(body);
  });

  it('inlineNoteAssetPaths 对没有图片的正文不做任何请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(inlineNoteAssetPaths('纯文字', BASE_API)).resolves.toBe('纯文字');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
