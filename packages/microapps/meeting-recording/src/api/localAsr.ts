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

/**
 * 配置的默认值 —— 与后端 `RecordingSttConfig::default()` 一致。
 *
 * 必须带上默认值再写回：这个 key 此前**没有任何前端写过**，读回来往往是空的；
 * 直接把 `{engine: 'local'}` 写回去会让后端丢失其它字段的覆盖值。
 */
const DEFAULT_STT_CONFIG: MeetingRecordingSttConfig = {
  base_url: 'http://extranet.badousoft.com:28021',
  model: 'whisper-large-v3',
  language: 'zh',
  prompt: '请准确转录会议录音。',
  api_key: 'local',
  engine: 'remote',
  polish_enabled: true,
};

/** 读录音转写配置（缺字段用默认值补齐）。 */
export const fetchSttConfig = async (): Promise<MeetingRecordingSttConfig> => {
  const config = await ipcBridge.localAsr.getConfig.invoke();
  return { ...DEFAULT_STT_CONFIG, ...config };
};

/** 写录音转写配置（整体覆盖 —— 读-改-写由调用方保证）。 */
export const saveSttConfig = async (config: MeetingRecordingSttConfig): Promise<void> => {
  await ipcBridge.localAsr.setConfig.invoke(config);
};

/**
 * 是否已经弹过一次录音设置。
 *
 * 用来决定「首次录音前是否要先弹设置」：只有从没确认过的人才会被打断一次，
 * 之后点「开始录音」直接开录，改设置走录音按钮旁的设置按钮。
 */
export const fetchSettingsConfirmed = async (): Promise<boolean> => {
  const confirmed = await ipcBridge.localAsr.getSettingsConfirmed.invoke();
  return confirmed === true;
};

/** 标记「录音设置已完成」。 */
export const markSettingsConfirmed = async (): Promise<void> => {
  await ipcBridge.localAsr.setSettingsConfirmed.invoke(true);
};
