/**
 * 本地转写（Local ASR）的类型。
 *
 * wire 形状与 `BadouWorkCore/crates/aionui-api-types/src/local_asr.rs` 一一对应。
 */

/** 转写引擎。 */
export type LocalAsrEngine = 'remote' | 'local';

/** 模型档位。 */
export type LocalAsrModelTier = 'default' | 'fast' | 'high-accuracy' | 'dialect' | 'multilingual';

/**
 * 录音转写的完整配置 —— 对应后端 `RecordingSttConfig`。
 *
 * 存在 client preference key `tools.meetingRecordingSpeechToText` 下。
 */
export type MeetingRecordingSttConfig = {
  /** 远程引擎：接口地址。 */
  base_url: string;
  /** 远程引擎：模型名。 */
  model: string;
  language: string;
  prompt: string;
  api_key: string;

  /** 转写引擎，默认远程。 */
  engine?: LocalAsrEngine;
  /** 本地引擎：运行时 id。 */
  local_runtime_id?: string;
  /** 本地引擎：模型 id。 */
  local_model_id?: string;
  /** 本地引擎：子进程线程数。 */
  local_threads?: number;
  /** 是否用 LLM 把口语文本整理成标准书面中文，默认开。 */
  polish_enabled?: boolean;
  /** 整理用的 provider id；空表示跟随默认模型。 */
  polish_provider_id?: string;
  /** 整理用的模型 id。 */
  polish_model?: string;
};

/** 清单里的模型条目。 */
export type LocalAsrModel = {
  model_id: string;
  display_name: string;
  description: string;
  tier: LocalAsrModelTier;
  /** 归档体积（字节）。 */
  size_bytes: number;
  /** 是否已安装就绪。 */
  installed: boolean;
  /** 依赖的其它模型 id。 */
  requires: string[];
};

/** 清单里的运行时条目。 */
export type LocalAsrRuntime = {
  runtime_id: string;
  version: string;
  installed: boolean;
  platform: string;
  /** 归档体积（字节）。 */
  size_bytes: number;
};

/** `GET /api/local-asr/catalog` 的响应。 */
export type LocalAsrCatalog = {
  runtimes: LocalAsrRuntime[];
  models: LocalAsrModel[];
};

/** 下载任务进度。 */
export type LocalAsrDownloadProgress = {
  task_id: string;
  file_name: string;
  downloaded_bytes: number;
  total_bytes: number;
  status: 'pending' | 'downloading' | 'done' | 'failed';
  error?: string;
};

/**
 * 「录音设置」弹窗的模式。
 *
 * - `start`：首次录音前的设置 —— 确认后**直接开始录音**（旧行为）。
 * - `settings`：录音按钮旁的「录音设置」—— 确认即**保存并关闭**，不开录。
 */
export type RecordingSettingsMode = 'start' | 'settings';
