/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { isSupportedDocumentPath } from './documentExtensions';

/**
 * 规范化系统交过来的"被打开文件"路径。
 *
 * 真实世界里同一个文件会以三种形态到达我们手上：
 *  - 带引号：Windows 的 shell 会把含空格的路径包成 `"C:\My Docs\a.md"`
 *  - `file://` URL：部分桌面环境 / shell 传的是 URL 而不是路径
 *  - Windows 扩展长度前缀：`\\?\C:\...`（Node 的 `fs` 认，但展示和比较都不友好）
 *
 * 纯函数 —— 不碰 fs，所以可以直接单测。
 */
export const normalizeOpenedPath = (raw: string): string => {
  let value = (raw ?? '').trim();
  if (!value) return '';

  // 成对引号
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }

  // file:// URL → 路径
  if (/^file:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      let filePath = decodeURIComponent(url.pathname);
      // Windows 的 file URL 路径以 /C:/ 开头，要去掉那个斜杠
      if (/^\/[A-Za-z]:/.test(filePath)) filePath = filePath.slice(1);
      // UNC：file://server/share → //server/share
      const host = url.hostname;
      value = host && host !== 'localhost' ? `//${host}${filePath}` : filePath;
    } catch {
      // 不是合法 URL 就原样返回，交给后续校验
    }
  }

  // Windows 扩展长度前缀（与 renderer/utils/file/fileSelection.ts 的 stripWindowsVerbatimPrefix 同款）
  if (value.startsWith('\\\\?\\UNC\\')) value = `\\\\${value.slice('\\\\?\\UNC\\'.length)}`;
  else if (value.startsWith('\\\\?\\')) value = value.slice('\\\\?\\'.length);

  return value;
};

/**
 * 从命令行参数里挑出"被打开的文档路径"。
 *
 * 过滤规则：
 *  - 以 `-` 开头的是 Chromium / Electron 开关，不是文件
 *  - 形如 `scheme://` 的是协议参数（`badouwork://` 深链已有专门处理）
 *  - 扩展名不在白名单里的不是我们注册的文档类型（可执行文件、目录等）
 *
 * 不做存在性检查 —— 那是 IO，留在主进程那一侧做，纯函数才好测。
 */
export const extractFilePathsFromArgv = (argv: readonly string[]): string[] => {
  const result: string[] = [];
  for (const arg of argv) {
    if (!arg) continue;
    if (arg.startsWith('-')) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) continue;

    const normalized = normalizeOpenedPath(arg);
    if (!normalized) continue;
    if (!isSupportedDocumentPath(normalized)) continue;
    if (!result.includes(normalized)) result.push(normalized);
  }
  return result;
};

/**
 * 把路径拆成"段"：统一分隔符、丢掉空段、解析 `.` 与 `..`。
 *
 * **不用 Node 的 `path`** —— 这个模块主进程和渲染进程共用，而渲染进程没有开
 * `nodeIntegration`（见 `packages/desktop/src/index.ts` 的 `webPreferences`），
 * 浏览器上下文里 `path` 是个空壳，`path.resolve()` 会直接炸。AGENTS.md 也把
 * "渲染进程不得使用 Node API"列为硬性红线。
 */
const splitPathSegments = (filePath: string): string[] => {
  const segments: string[] = [];
  for (const raw of filePath.split(/[\\/]+/)) {
    if (!raw || raw === '.') continue;
    if (raw === '..') {
      // 上溯一层；已经到顶（根目录）就没有可上溯的段，丢弃这个 `..`
      if (segments.length > 0 && segments[segments.length - 1] !== '..') {
        segments.pop();
      }
      continue;
    }
    segments.push(raw);
  }
  return segments;
};

/**
 * 判断 `child` 是否位于 `parent` 目录之内（含两者相等）。
 *
 * 比的是**路径段**，不是字符串前缀 —— `/w/docs-backup` 不是 `/w/docs` 的子目录，
 * 前缀比较会把它算成是。`..` 与 `.` 在分段时已经解析掉，所以相对路径也能比。
 *
 * Windows 路径不区分大小写（`C:\Users` 与 `c:\users` 是同一个目录），
 * 带盘符时按大小写不敏感比较。
 */
export const isPathInside = (child: string, parent: string): boolean => {
  if (!child || !parent) return false;

  const childSegments = splitPathSegments(child);
  const parentSegments = splitPathSegments(parent);
  if (parentSegments.length > childSegments.length) return false;

  // 盘符开头 → Windows 路径 → 大小写不敏感
  const caseInsensitive = /^[A-Za-z]:/.test(child) || /^[A-Za-z]:/.test(parent);
  const normalize = (segment: string): string => (caseInsensitive ? segment.toLowerCase() : segment);

  for (let index = 0; index < parentSegments.length; index += 1) {
    if (normalize(childSegments[index]) !== normalize(parentSegments[index])) return false;
  }
  return true;
};
