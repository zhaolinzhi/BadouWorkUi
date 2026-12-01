/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记图片的路径映射。
 *
 * 正文里存的是**相对路径**(`assets/<noteId>/<file>`,相对笔记 `.md` 自己),
 * 编辑器 DOM 里用的是**完整 URL**(`${baseApi}/notes/assets/<noteId>/<file>`)。
 * 两边由本文件的纯函数互相转换:
 *
 * - `expandNoteAssetPaths`   正文 → 编辑器
 * - `collapseNoteAssetPaths` 编辑器 → 正文
 * - `findNoteAssetRelPaths`  正文里引用到的图片清单
 *
 * 三个函数都**不碰** `data:` URL 与外链 http(s) 图片 —— 这正是老笔记(正文里
 * 还是 base64)能继续正常显示的原因。
 */

/** 笔记文件同级目录里放图片的子目录名。 */
export const NOTE_ASSET_DIR = 'assets';

/** 笔记 id:后端生成的是 `nt_<uuid-v7>`。 */
const NOTE_ID = '[A-Za-z0-9_-]+';

/** 图片文件名:后端生成的 `<32 位小写十六进制>.<扩展名>`。 */
const ASSET_FILE = '[0-9a-f]{32}\\.[A-Za-z0-9]{1,8}';

/** 正文里存的相对路径:`assets/<noteId>/<file>`。 */
const ASSET_REL = `${NOTE_ASSET_DIR}/(${NOTE_ID})/(${ASSET_FILE})`;

/** markdown 图片语法:`![alt](assets/<noteId>/<file>)`。用前瞻把标题留给原地。 */
const MD_IMAGE_RE = new RegExp(`(!\\[[^\\]]*\\]\\()${ASSET_REL}(?=[)\\s])`, 'g');

/** HTML 图片语法:`<img src="assets/<noteId>/<file>">`。 */
const HTML_IMAGE_RE = new RegExp(`(\\bsrc\\s*=\\s*["'])${ASSET_REL}(["'])`, 'g');

/**
 * 编辑器里的完整 URL:`…/notes/assets/<noteId>/<file>`。
 *
 * 前缀可选(scheme + host 可省、`/api` 之类的路径前缀可省)—— 后端端口是临时
 * 的,重启就变,所以这里按**路径后缀**匹配,不能写死 host。
 */
const ASSET_URL_RE = new RegExp(`(?:[a-z][a-z0-9+.-]*://[^\\s)"'(<]*)?(?:/[^\\s)"'(<]*)*/notes/${ASSET_REL}`, 'gi');

/** 正文里任意位置出现的相对路径(用于扫描,不做语法限定)。 */
const ASSET_REL_SCAN_RE = new RegExp(ASSET_REL, 'g');

/** 图片的完整 URL。 */
export const buildNoteAssetUrl = (baseApi: string, relPath: string): string => `${baseApi}/notes/${relPath}`;

/**
 * 正文 → 编辑器:把图片语法里的相对路径换成完整 URL。
 *
 * 只改**图片位置**(markdown 的 `](…)` 与 HTML 的 `src="…"`),正文里恰好写着
 * 同一串文本的地方不动。
 */
export const expandNoteAssetPaths = (markdown: string, baseApi: string): string => {
  if (!markdown) return markdown;
  return markdown
    .replace(MD_IMAGE_RE, (_match, open: string, noteId: string, file: string) => {
      return `${open}${buildNoteAssetUrl(baseApi, `${NOTE_ASSET_DIR}/${noteId}/${file}`)}`;
    })
    .replace(HTML_IMAGE_RE, (_match, open: string, noteId: string, file: string, close: string) => {
      return `${open}${buildNoteAssetUrl(baseApi, `${NOTE_ASSET_DIR}/${noteId}/${file}`)}${close}`;
    });
};

/**
 * 编辑器 → 正文:把完整 URL 换回相对路径。
 *
 * 与 host 无关:后端端口变了以后,编辑器里残留的旧端口 URL 也能正确还原。
 */
export const collapseNoteAssetPaths = (markdown: string): string => {
  if (!markdown) return markdown;
  return markdown.replace(ASSET_URL_RE, (_match, noteId: string, file: string) => {
    return `${NOTE_ASSET_DIR}/${noteId}/${file}`;
  });
};

/** 正文里引用到的图片相对路径(去重,保持出现顺序)。 */
export const findNoteAssetRelPaths = (markdown: string): string[] => {
  if (!markdown) return [];
  const found = [...markdown.matchAll(ASSET_REL_SCAN_RE)].map((match) => match[0]);
  return [...new Set(found)];
};
