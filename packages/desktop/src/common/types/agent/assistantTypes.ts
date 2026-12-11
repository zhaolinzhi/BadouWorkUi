/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

// Mirror of aionui-api-types/src/assistant.rs.
// Any shape change on either side requires a same-PR update on the other.

export type AssistantSource = 'builtin' | 'generated' | 'user';
export type AssistantAgentStatus = 'missing' | 'online' | 'offline' | 'unchecked';
export type AssistantAgentSource = 'internal' | 'builtin' | 'extension' | 'custom';

export type AssistantAgent = {
  type: string;
  source: AssistantAgentSource;
  acp_backend?: string;
};

/**
 * 助手运行时信息的**最小形状** —— 只挑助手时真正用到的字段。
 *
 * 主应用传完整的 `Assistant`，知识库微应用传自己的窄类型 —— 两边都能用
 * 同一份挑助手的规则，不必互相转换类型。
 */
export type AssistantAgentLike = {
  type?: string;
  source?: string;
  acp_backend?: string;
};

/** 挑助手时用到的最小字段集。 */
export type AssistantSelectionCandidate = {
  id: string;
  enabled?: boolean;
  source?: string;
  agent?: AssistantAgentLike;
};

export function assistantRuntimeKey(assistant?: Pick<Assistant, 'agent'> | null): string {
  return assistant?.agent?.acp_backend || assistant?.agent?.type || '';
}

export function isAionrsAssistant(assistant?: { agent?: AssistantAgentLike } | null): boolean {
  return assistant?.agent?.type === 'aionrs';
}

/**
 * Badou Cli — the internal aionrs runtime shipped with the product. Distinct
 * from other aionrs-backed assistants (e.g. generated ones), so the default
 * agent selection can prefer it explicitly.
 */
export function isInternalAionrsAssistant(assistant?: { agent?: AssistantAgentLike } | null): boolean {
  return assistant?.agent?.type === 'aionrs' && assistant?.agent?.source === 'internal';
}

/**
 * 挑一个默认助手 —— 优先用 Badou Cli（内置 aionrs 运行时），其次是
 * 生成出来的 aionrs 助手，再次是任意 aionrs 助手，最后才是列表里的第一个。
 *
 * 放在这里（而不是 renderer 的 hook 里）是因为知识库微应用也要挑默认助手：
 * 那个模块没有任何运行时依赖，微应用 import 它不会带出第二个 WebSocket 实例。
 */
export function pickDefaultAssistantSelectionKey(assistants: readonly AssistantSelectionCandidate[]): string | null {
  const enabledAssistants = assistants.filter((assistant) => assistant.enabled !== false);
  const preferred =
    enabledAssistants.find((assistant) => isInternalAionrsAssistant(assistant)) ??
    enabledAssistants.find((assistant) => assistant.source === 'generated' && isAionrsAssistant(assistant)) ??
    enabledAssistants.find((assistant) => isAionrsAssistant(assistant)) ??
    enabledAssistants[0];
  return preferred?.id ?? null;
}

/**
 * 挑一个默认的 **aionrs** 助手 —— 只在 aionrs 助手里挑。
 *
 * 与 {@link pickDefaultAssistantSelectionKey} 的差别是最后那个「列表里的第一个」：
 * 那个兜底可能挑到 ACP 助手，而「问知识库」建的是 aionrs 会话（只有 aionrs
 * 能挂 MCP），挑到 ACP 助手就建不出会话。
 */
export function pickDefaultAionrsAssistantSelectionKey(
  assistants: readonly AssistantSelectionCandidate[]
): string | null {
  const aionrsAssistants = assistants.filter(
    (assistant) => assistant.enabled !== false && isAionrsAssistant(assistant)
  );
  const preferred =
    aionrsAssistants.find((assistant) => isInternalAionrsAssistant(assistant)) ??
    aionrsAssistants.find((assistant) => assistant.source === 'generated') ??
    aionrsAssistants[0];
  return preferred?.id ?? null;
}

/**
 * 助手配置的**默认模型** —— 模型名（不带 provider 前缀）。
 *
 * 两种模式：
 *
 * - `fixed` —— 固定成某个模型，取 `defaults.model.value`；
 * - `auto` —— 「记住上次用的」，取 `preferences.last_model_id`。
 *
 * 放在 `common` 而不是 renderer 的 hook 里，是因为知识库微应用也要用同一份
 * 规则 —— 两边对同一个助手算出的默认模型必须一致，否则同一个助手在两个
 * 入口会用不同的模型起会话。
 */
export function resolveAssistantDefaultModelId(
  detail:
    | {
        defaults?: { model?: { mode?: string; value?: string } };
        preferences?: { last_model_id?: string };
      }
    | null
    | undefined
): string | undefined {
  const mode = detail?.defaults?.model?.mode;
  if (mode === 'fixed') return detail?.defaults?.model?.value || undefined;
  if (mode === 'auto') return detail?.preferences?.last_model_id || undefined;
  return undefined;
}

export interface Assistant {
  id: string;
  source: AssistantSource;
  name: string;
  name_i18n: Record<string, string>;
  description?: string;
  description_i18n: Record<string, string>;
  avatar?: string;
  enabled: boolean;
  sort_order: number;
  agent_id: string;
  agent?: AssistantAgent;
  enabled_skills: string[];
  custom_skill_names: string[];
  disabled_builtin_skills: string[];
  context?: string;
  context_i18n: Record<string, string>;
  prompts: string[];
  prompts_i18n: Record<string, string[]>;
  models: string[];
  last_used_at?: number;
  agent_status: AssistantAgentStatus;
  agent_status_message?: string;
  team_selectable: boolean;
  team_block_reason?: string;
  deletable: boolean;
}

export interface AssistantProfile {
  name: string;
  name_i18n: Record<string, string>;
  description?: string;
  description_i18n: Record<string, string>;
  avatar?: string;
}

export interface AssistantState {
  enabled: boolean;
  sort_order: number;
  last_used_at?: number;
}

export interface AssistantEngine {
  agent_id: string;
  agent?: AssistantAgent;
}

export interface AssistantRules {
  content: string;
  storage_mode: string;
}

export interface AssistantPrompts {
  recommended: string[];
  recommended_i18n: Record<string, string[]>;
  /**
   * Per-assistant plan-mode system prompt override for aionrs agents.
   * `undefined` (missing on the wire) and `null` both mean "use the upstream
   * aionrs default"; a non-empty string is a user-provided override. An empty
   * string is normalised to `null` on the server side after trim.
   */
  plan_mode_prompt_template?: string | null;
}

export interface AssistantDefaultScalar {
  mode: string;
  value?: string;
}

export interface AssistantDefaultList {
  mode: string;
  value: string[];
}

export interface AssistantDefaults {
  model: AssistantDefaultScalar;
  permission: AssistantDefaultScalar;
  thought_level: AssistantDefaultScalar;
  skills: AssistantDefaultList;
  mcps: AssistantDefaultList;
}

export interface AssistantDefaultsRequest {
  model?: AssistantDefaultScalar;
  permission?: AssistantDefaultScalar;
  thought_level?: AssistantDefaultScalar;
  skills?: AssistantDefaultList;
  mcps?: AssistantDefaultList;
}

export interface AssistantCapabilities {
  default_skill_ids: string[];
  custom_skill_names: string[];
  default_disabled_builtin_skill_ids: string[];
}

export interface AssistantPreferences {
  last_model_id?: string;
  last_permission_value?: string;
  last_thought_level_value?: string;
  last_skill_ids: string[];
  last_disabled_builtin_skill_ids: string[];
  last_mcp_ids: string[];
}

export interface AssistantDetail {
  id: string;
  source: AssistantSource;
  agent_status: AssistantAgentStatus;
  agent_status_message?: string;
  team_selectable: boolean;
  team_block_reason?: string;
  deletable: boolean;
  profile: AssistantProfile;
  state: AssistantState;
  engine: AssistantEngine;
  rules: AssistantRules;
  prompts: AssistantPrompts;
  defaults: AssistantDefaults;
  capabilities: AssistantCapabilities;
  preferences: AssistantPreferences;
}

export interface CreateAssistantRequest {
  id?: string;
  name: string;
  description?: string;
  avatar?: string;
  agent_id?: string;
  enabled_skills?: string[];
  custom_skill_names?: string[];
  disabled_builtin_skills?: string[];
  prompts?: string[];
  models?: string[];
  name_i18n?: Record<string, string>;
  description_i18n?: Record<string, string>;
  prompts_i18n?: Record<string, string[]>;
  recommended_prompts?: string[];
  recommended_prompts_i18n?: Record<string, string[]>;
  /**
   * aionrs-only: per-assistant plan-mode system prompt override. Empty / whitespace
   * values are interpreted as "clear the override" by the backend.
   */
  plan_mode_prompt_template?: string;
  defaults?: AssistantDefaultsRequest;
}

export type UpdateAssistantRequest = Partial<Omit<CreateAssistantRequest, 'id'>> & {
  id: string;
};

export interface SetAssistantStateRequest {
  id: string;
  enabled?: boolean;
  sort_order?: number;
  last_used_at?: number;
}

export interface ImportAssistantsRequest {
  assistants: CreateAssistantRequest[];
}

export interface ImportError {
  id: string;
  error: string;
}

export interface ImportAssistantsResult {
  imported: number;
  skipped: number;
  failed: number;
  errors: ImportError[];
}
