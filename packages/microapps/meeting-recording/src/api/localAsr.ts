/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 本地转写 HTTP 客户端。
 *
 * 走宿主注入的 `window.ipcBridge.localAsr` —— 微应用 bundle 里自带的
 * httpBridge 副本解析不出后端端口（qiankun 沙箱下读不到
 * `window.__backendPort`），自己 fetch 会打到 Vite dev server 上 404。
 */
import type { LocalAsrCatalog, LocalAsrDownloadProgress, MeetingRecordingSttConfig } from '@common/types/localAsr';
import { ipcBridge } from '../__qiankun__/ipc';

/** 取模型与运行时清单。 */
export const fetchCatalog = async (): Promise<LocalAsrCatalog> => ipcBridge.localAsr.catalog.invoke();

/** 发起模型下载，返回 task_id。 */
export const installModel = async (modelId: string): Promise<string> => {
  const result = await ipcBridge.localAsr.installModel.invoke({ modelId });
  return result.task_id;
};

/** 发起运行时下载，返回 task_id。 */
export const installRuntime = async (runtimeId: string): Promise<string> => {
  const result = await ipcBridge.localAsr.installRuntime.invoke({ runtimeId });
  return result.task_id;
};

/** 查下载进度。 */
export const fetchTaskProgress = async (taskId: string): Promise<LocalAsrDownloadProgress> =>
  ipcBridge.localAsr.taskProgress.invoke({ taskId });

/** 读录音转写配置。 */
export const fetchSttConfig = async (): Promise<MeetingRecordingSttConfig> => {
  const config = await ipcBridge.localAsr.getConfig.invoke();
  return config ?? ({} as MeetingRecordingSttConfig);
};

/** 写录音转写配置（整体覆盖 —— 读-改-写由调用方保证）。 */
export const saveSttConfig = async (config: MeetingRecordingSttConfig): Promise<void> => {
  await ipcBridge.localAsr.setConfig.invoke(config);
};
