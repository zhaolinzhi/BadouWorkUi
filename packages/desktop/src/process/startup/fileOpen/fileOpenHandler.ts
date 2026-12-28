/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import { app } from 'electron';
import { ipcBridge } from '@/common';
import {
  extractFilePathsFromArgv,
  isSupportedDocumentPath,
  normalizeOpenedPath,
} from '@/common/utils/fileAssociations';
import { registerWindowsDocumentAssociations } from './windowsRegistry';

/**
 * 还没被渲染进程领走的"打开请求"。
 *
 * 渲染进程挂载前系统就把文件交过来了（macOS 冷启动的 `open-file` 尤其如此），
 * 那时 `received` 事件没人听。保留一份，渲染进程挂载时用 `claimPending` 取走。
 */
let pendingOpenedFiles: string[] = [];

/** 已经被转发过的路径 —— 同一个文件不重复打开。 */
const forwardedPaths = new Set<string>();

/** pending 是否已经被领取。领取之后不再累积，事件是唯一的送达通道。 */
let pendingClaimed = false;

/**
 * 重置模块状态（测试专用）。
 *
 * `forwardedPaths` 与 pending 队列都是模块级状态 —— 同一个测试文件里多次
 * `dispatchOpenedFile` 会互相影响。不重置的话，前面用例注册过的路径会让后面的
 * 用例静默跳过，断言全部变成空数组。
 */
export const resetFileOpenStateForTest = (): void => {
  forwardedPaths.clear();
  pendingOpenedFiles = [];
  pendingClaimed = false;
};

/**
 * 转发一个"被打开的文件"。
 *
 * 校验三件事：扩展名是我们注册过的、路径存在、是个文件。任何一条不满足就
 * 静默忽略 —— 系统偶尔会把参数、目录、临时文件一起塞进来。
 */
export const dispatchOpenedFile = (rawPath: string): void => {
  const filePath = normalizeOpenedPath(rawPath);
  if (!filePath) return;
  if (!isSupportedDocumentPath(filePath)) return;
  if (forwardedPaths.has(filePath)) return;

  try {
    if (!fs.statSync(filePath).isFile()) return;
  } catch {
    return; // 不存在或无权限
  }

  forwardedPaths.add(filePath);
  if (!pendingClaimed) pendingOpenedFiles.push(filePath);
  ipcBridge.fileOpen.received.emit({ path: filePath });
};

/**
 * 领取待处理的打开请求。领取后清空 —— 第二次调用返回空数组，
 * 防止一个反复挂载的 provider 把同一个文件重开一遍。
 */
export const claimPendingOpenedFiles = (): string[] => {
  if (pendingClaimed) return [];
  pendingClaimed = true;
  const files = pendingOpenedFiles;
  pendingOpenedFiles = [];
  return files;
};

/**
 * 注册主进程侧的捕获与转发。
 *
 * 必须在 `app.whenReady()` 之前调用 —— macOS 的 `open-file` 在冷启动时会在
 * ready 之前送达，监听注册晚了就收不到。
 */
export const installFileOpenHandler = (): void => {
  // Windows：把 BadouWork 注册成当前用户这些文档类型的默认打开方式。
  // 内部自带平台与打包态门禁，非 Windows / 开发态直接返回。
  registerWindowsDocumentAssociations();

  // macOS：双击文件 → open-file
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    dispatchOpenedFile(filePath);
  });

  // Windows / Linux：冷启动时文件路径就在命令行里
  for (const filePath of extractFilePathsFromArgv(process.argv)) {
    dispatchOpenedFile(filePath);
  }

  ipcBridge.fileOpen.claimPending.provider(() => claimPendingOpenedFiles());
};
