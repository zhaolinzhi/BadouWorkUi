/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ModelImageInputCapability,
  ModelOpenAiApiMode,
  ModelSettings,
  ModelToolWireShape,
  ModelType,
} from '@/common/config/storage';

/**
 * Capability matching regex patterns
 */
export const CAPABILITY_PATTERNS: Record<ModelType, RegExp> = {
  text: /gpt|claude|gemini|qwen|llama|mistral|deepseek/i,
  vision: /4o|claude-3|gemini-.*-pro|gemini-.*-flash|gemini-2\.0|qwen-vl|llava|vision/i,
  function_calling: /gpt-4|claude-3|gemini|qwen|deepseek/i,
  image_generation: /flux|diffusion|stabilityai|sd-|dall|cogview|janus|midjourney|mj-|imagen/i,
  web_search: /search|perplexity/i,
  reasoning: /o1-|reasoning|think/i,
  embedding: /(?:^text-|embed|bge-|e5-|LLM2Vec|retrieval|uae-|gte-|jina-clip|jina-embeddings|voyage-)/i,
  rerank: /(?:rerank|re-rank|re-ranker|re-ranking|retrieval|retriever)/i,
  excludeFromPrimary: /dall-e|flux|stable-diffusion|midjourney|flash-image|image|embed|rerank/i,
};

/**
 * Explicit exclusion lists (blacklist) for capabilities
 */
export const CAPABILITY_EXCLUSIONS: Record<ModelType, RegExp[]> = {
  text: [],
  vision: [/embed|rerank|dall-e|flux|stable-diffusion/i],
  function_calling: [
    /aqa(?:-[\w-]+)?/i,
    /imagen(?:-[\w-]+)?/i,
    /o1-mini/i,
    /o1-preview/i,
    /gemini-1(?:\\.[\w-]+)?/i,
    /dall-e/i,
    /embed/i,
    /rerank/i,
  ],
  image_generation: [],
  web_search: [],
  reasoning: [],
  embedding: [],
  rerank: [],
  excludeFromPrimary: [],
};

/**
 * Get the lowercase, normalized base model name for matching.
 */
export const getBaseModelName = (modelName: string): string => {
  return modelName
    .toLowerCase()
    .replace(/[^a-z0-9./-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
};

export type ModelOpenAiApiModeChoice = ModelOpenAiApiMode | 'auto';
export type ModelImageInputChoice = ModelImageInputCapability | 'auto';
export type ModelToolWireShapeChoice = ModelToolWireShape | 'auto';

/** Whether a provider/model protocol can select an OpenAI wire API. */
export const supportsOpenAiApiMode = (platform: string, modelProtocol = 'openai'): boolean => {
  if (platform === 'new-api') return modelProtocol === 'openai';
  return !['anthropic', 'bedrock', 'gemini', 'gemini-vertex-ai'].includes(platform);
};

/** Per-model token limit overrides (optional). All fields are positive integers in tokens. */
export interface ModelLimitInput {
  contextWindowSize?: number;
  maxContentLength?: number;
  maxResponseLength?: number;
}

/** Apply explicit settings to models while keeping automatic values absent on the wire. */
export const updateModelSettings = (
  current: Record<string, ModelSettings> | undefined,
  modelIds: string[],
  imageInput: ModelImageInputChoice,
  openAiApiMode: ModelOpenAiApiModeChoice,
  toolWireShape: ModelToolWireShapeChoice,
  limits?: ModelLimitInput
): Record<string, ModelSettings> => {
  const next = { ...current };

  for (const modelId of modelIds) {
    const limitsEmpty = !limits?.contextWindowSize && !limits?.maxContentLength && !limits?.maxResponseLength;
    if (imageInput === 'auto' && openAiApiMode === 'auto' && toolWireShape === 'auto' && limitsEmpty) {
      delete next[modelId];
      continue;
    }
    const settings: ModelSettings = { ...(next[modelId] ?? {}) };
    if (imageInput !== 'auto') settings.image_input = imageInput;
    else delete settings.image_input;
    if (openAiApiMode !== 'auto') settings.openai_api_mode = openAiApiMode;
    else delete settings.openai_api_mode;
    if (toolWireShape !== 'auto') settings.tool_wire_shape = toolWireShape;
    else delete settings.tool_wire_shape;
    if (limits?.contextWindowSize) settings.context_window_size = limits.contextWindowSize;
    else delete settings.context_window_size;
    if (limits?.maxContentLength) settings.max_content_length = limits.maxContentLength;
    else delete settings.max_content_length;
    if (limits?.maxResponseLength) settings.max_response_length = limits.maxResponseLength;
    else delete settings.max_response_length;
    next[modelId] = settings;
  }

  return next;
};

/**
 * 判断「哪些模型可用」只需要 provider 的这几个字段 —— 收窄成结构类型后，
 * 知识库微应用（只能拿到后端返回的 JSON）也能用同一份实现，不必各写一遍。
 */
export type ModelAvailabilityProvider = {
  id: string;
  models?: string[];
  model_enabled?: Record<string, boolean>;
};

/**
 * Check whether a specific model within a provider has a given capability.
 * Returns true (supported), false (excluded), or undefined (unknown).
 *
 * 参数只用到模型名 —— provider 在这里只是为了与调用点的形状一致。
 */
export const hasSpecificModelCapability = (
  _platformModel: ModelAvailabilityProvider,
  modelName: string,
  type: ModelType
): boolean | undefined => {
  const baseModelName = getBaseModelName(modelName);
  const exclusions = CAPABILITY_EXCLUSIONS[type];
  const pattern = CAPABILITY_PATTERNS[type];

  const isExcluded = exclusions.some((excludePattern) => excludePattern.test(baseModelName));
  if (isExcluded) return false;

  return pattern.test(baseModelName) ? true : undefined;
};

// ---------------------------------------------------------------------------
// 可用模型过滤
// ---------------------------------------------------------------------------

/**
 * 缓存 provider 的可用模型列表 —— key 含 models 与 model_enabled，
 * 配置一变 key 就变，缓存自然失效。
 */
const availableModelsCache = new Map<string, string[]>();

/**
 * 取出某个 provider 下「能用来对话」的模型。
 *
 * 判定规则（与新会话页的模型下拉一致）：
 *   1. 模型被 `model_enabled` 关掉 → 排除；
 *   2. 不支持 function_calling → 排除（对话要用工具）；
 *   3. 命中 excludeFromPrimary（嵌入 / 重排 / 生图等）→ 排除。
 *
 * 放在 `common` 而不是 renderer 是因为知识库微应用也要用同一份数据 ——
 * 微应用不能静态 import `@/common` 的 **bridge**（那会带出第二个 WebSocket
 * 实例），但这个模块只有类型依赖，运行时不引入任何副作用。
 */
export const getAvailableModels = (provider: ModelAvailabilityProvider): string[] => {
  const modelEnabledKey = provider.model_enabled ? JSON.stringify(provider.model_enabled) : 'all-enabled';
  const cacheKey = `${provider.id}-${(provider.models || []).join(',')}-${modelEnabledKey}`;

  const cached = availableModelsCache.get(cacheKey);
  if (cached) return cached;

  const result: string[] = [];
  for (const modelName of provider.models || []) {
    if (provider.model_enabled?.[modelName] === false) continue;

    const functionCalling = hasSpecificModelCapability(provider, modelName, 'function_calling');
    const excluded = hasSpecificModelCapability(provider, modelName, 'excludeFromPrimary');
    if ((functionCalling === true || functionCalling === undefined) && excluded !== true) {
      result.push(modelName);
    }
  }

  availableModelsCache.set(cacheKey, result);
  return result;
};
