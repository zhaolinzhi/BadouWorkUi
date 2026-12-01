/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记图片的路径映射 —— 正文存相对路径,编辑器用完整 URL。
 */
import { describe, expect, it } from 'vitest';
import { buildNoteAssetUrl, collapseNoteAssetPaths, expandNoteAssetPaths, findNoteAssetRelPaths } from '../assetPaths';

const BASE_API = 'http://127.0.0.1:50548/api';
const NOTE_ID = 'nt_0192f3a4-1111-2222-3333-444455556666';
const FILE = `${'a'.repeat(32)}.png`;
const REL = `assets/${NOTE_ID}/${FILE}`;
const URL = `${BASE_API}/notes/${REL}`;

describe('assetPaths', () => {
  it('buildNoteAssetUrl 把相对路径拼成后端 URL', () => {
    expect(buildNoteAssetUrl(BASE_API, REL)).toBe(URL);
  });

  it('expand 把 markdown 图片语法里的相对路径换成完整 URL', () => {
    expect(expandNoteAssetPaths(`![截图](${REL})`, BASE_API)).toBe(`![截图](${URL})`);
  });

  it('expand 保留图片标题', () => {
    expect(expandNoteAssetPaths(`![截图](${REL} "标题")`, BASE_API)).toBe(`![截图](${URL} "标题")`);
  });

  it('expand 也认 HTML 的 src', () => {
    expect(expandNoteAssetPaths(`<img src="${REL}">`, BASE_API)).toBe(`<img src="${URL}">`);
  });

  it('expand 不碰 data: URL 与外链图片', () => {
    const body = '![a](data:image/png;base64,AAA)\n\n![b](https://example.com/x.png)';
    expect(expandNoteAssetPaths(body, BASE_API)).toBe(body);
  });

  it('expand 不碰正文里非图片位置的同名文本', () => {
    const body = `路径写作 ${REL} 即可`;
    expect(expandNoteAssetPaths(body, BASE_API)).toBe(body);
  });

  it('collapse 把完整 URL 换回相对路径', () => {
    expect(collapseNoteAssetPaths(`![截图](${URL})`)).toBe(`![截图](${REL})`);
  });

  it('collapse 对任意 host/端口都成立(后端端口会变)', () => {
    const other = `${'b'.repeat(32)}.png`;
    expect(collapseNoteAssetPaths(`![a](http://127.0.0.1:9999/api/notes/assets/nt_1/${other})`)).toBe(
      `![a](assets/nt_1/${other})`
    );
    expect(collapseNoteAssetPaths(`![a](/api/notes/assets/nt_1/${other})`)).toBe(`![a](assets/nt_1/${other})`);
  });

  it('collapse 不碰 data: URL 与外链图片', () => {
    const body = '![a](data:image/png;base64,AAA)\n\n![b](https://example.com/x.png)';
    expect(collapseNoteAssetPaths(body)).toBe(body);
  });

  it('expand 与 collapse 互为逆运算', () => {
    const body = `![截图](${REL})\n\n正文`;
    expect(collapseNoteAssetPaths(expandNoteAssetPaths(body, BASE_API))).toBe(body);
  });

  it('expand 与 collapse 各自幂等', () => {
    const body = `![截图](${REL})`;
    const once = expandNoteAssetPaths(body, BASE_API);
    expect(expandNoteAssetPaths(once, BASE_API)).toBe(once);
    expect(collapseNoteAssetPaths(collapseNoteAssetPaths(body))).toBe(body);
  });

  it('不符合生成规则的文件名不被改写', () => {
    const body = '![a](assets/nt_1/../../etc/passwd)';
    expect(expandNoteAssetPaths(body, BASE_API)).toBe(body);
    expect(collapseNoteAssetPaths(body)).toBe(body);
  });

  it('findNoteAssetRelPaths 列出正文引用到的图片', () => {
    const body = `![a](${REL})\n\n![b](${REL})\n\n![c](data:image/png;base64,AAA)`;
    expect(findNoteAssetRelPaths(body)).toEqual([REL]);
  });
});
