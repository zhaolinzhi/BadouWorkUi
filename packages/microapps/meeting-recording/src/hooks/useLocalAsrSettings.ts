/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 本地转写设置的状态管理。
 *
 * 负责：读配置 → 读清单 → 起下载 → 轮询进度 → 写回配置。
 * 下载进度用轮询而不是事件 —— 与录音转写进度（`useRecordingPolling`）
 * 保持一致的机制。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalAsrCatalog, LocalAsrDownloadProgress, MeetingRecordingSttConfig } from '@common/types/localAsr';
import {
  fetchCatalog,
  fetchSttConfig,
  fetchTaskProgress,
  installModel,
  installRuntime,
  saveSttConfig,
} from '../api/localAsr';

/** 进度轮询间隔。 */
const POLL_INTERVAL_MS = 2000;

export type LocalAsrSettingsState = {
  config: MeetingRecordingSttConfig;
  catalog: LocalAsrCatalog;
  /** 进行中的下载：catalog id → 进度。 */
  progress: Record<string, LocalAsrDownloadProgress>;
  loading: boolean;
  error: string | null;
};

export type UseLocalAsrSettings = LocalAsrSettingsState & {
  /** 更新配置（读-改-写，整份覆盖）。 */
  updateConfig: (patch: Partial<MeetingRecordingSttConfig>) => Promise<void>;
  /** 开始下载一个模型。 */
  startModelDownload: (modelId: string) => Promise<void>;
  /** 开始下载运行时。 */
  startRuntimeDownload: (runtimeId: string) => Promise<void>;
  /** 当前平台是否有可用且已安装的运行时。 */
  runtimeReady: boolean;
};

export const useLocalAsrSettings = (): UseLocalAsrSettings => {
  const [state, setState] = useState<LocalAsrSettingsState>({
    config: {} as MeetingRecordingSttConfig,
    catalog: { runtimes: [], models: [] },
    progress: {},
    loading: true,
    error: null,
  });
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** 任务 id → catalog id，用来把进度映射回模型。 */
  const taskTargets = useRef<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [config, catalog] = await Promise.all([fetchSttConfig(), fetchCatalog()]);
        if (cancelled) return;
        setState((prev) => ({ ...prev, config, catalog, loading: false, error: null }));
      } catch (error) {
        if (!cancelled) {
          setState((prev) => ({
            ...prev,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          }));
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // 轮询进行中的下载。
  useEffect(() => {
    const activeTaskIds = Object.values(state.progress)
      .filter((p) => p.status === 'downloading' || p.status === 'pending')
      .map((p) => p.task_id);
    if (activeTaskIds.length === 0) {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    pollRef.current = setInterval(async () => {
      for (const taskId of activeTaskIds) {
        try {
          const progress = await fetchTaskProgress(taskId);
          const targetId = taskTargets.current[taskId] ?? progress.file_name;
          setState((prev) => {
            const catalog =
              progress.status === 'done'
                ? {
                    ...prev.catalog,
                    models: prev.catalog.models.map((m) => (m.model_id === targetId ? { ...m, installed: true } : m)),
                    runtimes: prev.catalog.runtimes.map((r) =>
                      r.runtime_id === targetId ? { ...r, installed: true } : r
                    ),
                  }
                : prev.catalog;
            return {
              ...prev,
              catalog,
              progress: { ...prev.progress, [targetId]: { ...progress, file_name: targetId } },
            };
          });
        } catch {
          // 轮询失败不清进度 —— 等下一轮。
        }
      }
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [state.progress]);

  const updateConfig = useCallback(async (patch: Partial<MeetingRecordingSttConfig>) => {
    let next: MeetingRecordingSttConfig = { ...patch } as MeetingRecordingSttConfig;
    setState((prev) => {
      next = { ...prev.config, ...patch } as MeetingRecordingSttConfig;
      return { ...prev, config: next };
    });
    await saveSttConfig(next);
  }, []);

  const startModelDownload = useCallback(async (modelId: string) => {
    const taskId = await installModel(modelId);
    taskTargets.current[taskId] = modelId;
    setState((prev) => ({
      ...prev,
      progress: {
        ...prev.progress,
        [modelId]: {
          task_id: taskId,
          file_name: modelId,
          downloaded_bytes: 0,
          total_bytes: prev.catalog.models.find((m) => m.model_id === modelId)?.size_bytes ?? 0,
          status: 'pending',
        },
      },
    }));
  }, []);

  const startRuntimeDownload = useCallback(async (runtimeId: string) => {
    const taskId = await installRuntime(runtimeId);
    taskTargets.current[taskId] = runtimeId;
    setState((prev) => ({
      ...prev,
      progress: {
        ...prev.progress,
        [runtimeId]: {
          task_id: taskId,
          file_name: runtimeId,
          downloaded_bytes: 0,
          total_bytes: prev.catalog.runtimes.find((r) => r.runtime_id === runtimeId)?.size_bytes ?? 0,
          status: 'pending',
        },
      },
    }));
  }, []);

  const runtimeReady = state.catalog.runtimes.some((r) => r.installed);

  return { ...state, updateConfig, startModelDownload, startRuntimeDownload, runtimeReady };
};
