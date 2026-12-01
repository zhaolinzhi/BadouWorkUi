/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 笔记图片的取回 —— 后端出图接口的调用方。
 */
import { buildNoteAssetUrl, findNoteAssetRelPaths } from './assetPaths';

/** 一次转 base64 的字节数上限(避免一次 apply 太多参数)。 */
const CHUNK_SIZE = 0x8000;

/** 字节数组 → base64。 */
const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
};

/**
 * 取一张笔记图片的字节,转成 `data:` URL。
 *
 * 取不到(404 / 网络错误)时返回 `null` —— 调用方决定是保留原路径还是放弃。
 */
export const fetchNoteAssetDataUrl = async (baseApi: string, relPath: string): Promise<string | null> => {
  try {
    const response = await fetch(buildNoteAssetUrl(baseApi, relPath));
    if (!response.ok) return null;
    const mime = response.headers.get('Content-Type') ?? 'application/octet-stream';
    const bytes = new Uint8Array(await response.arrayBuffer());
    return `data:${mime};base64,${bytesToBase64(bytes)}`;
  } catch (error) {
    console.error('[noteAssets] 取图片失败:', relPath, error);
    return null;
  }
};

/**
 * 把正文里引用的图片换成 `data:` URL,让文档自包含。
 *
 * 「添加到知识库」导出 .md 时用 —— 否则导出的文档里是一串指向本机的相对路径,
 * 在知识库里全是坏图。取不到的图片保留原相对路径(至少正文还在)。
 */
export const inlineNoteAssetPaths = async (markdown: string, baseApi: string): Promise<string> => {
  const relPaths = findNoteAssetRelPaths(markdown);
  if (relPaths.length === 0) return markdown;

  const dataUrls = await Promise.all(relPaths.map((relPath) => fetchNoteAssetDataUrl(baseApi, relPath)));
  let result = markdown;
  relPaths.forEach((relPath, index) => {
    const dataUrl = dataUrls[index];
    if (!dataUrl) return;
    result = result.split(relPath).join(dataUrl);
  });
  return result;
};
