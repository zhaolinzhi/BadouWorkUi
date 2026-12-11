/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 模型列表的**派生逻辑** —— AI 会话与「问知识库」共用同一份实现。
 *
 * 两个入口给用户看的模型必须一致：
 *
 * - 主应用的 AI 会话（新会话页的模型下拉 / 会话页的模型选择器）；
 * - 知识库微应用的「问知识库」页。
 *
 * 差异只允许出现在**外观**（触发按钮长什么样、下拉里要不要搜索框），数据这一层
 * 必须是同一份 —— 否则用户在两个入口会看到不同的模型、不同的启用状态，
 * 同一个助手在两处的默认模型也可能不一样。
 *
 * 所以这里只放**纯函数**：不碰 React、不发请求、不读全局状态。
 * 「哪些模型算可用」由调用方注入（两端都传主应用那份 `getAvailableModels`），
 * 共享层因此不必依赖主应用 —— 见 `@aionui/ui` 的依赖方向约束。
 */

/**
 * 判定「哪些模型可用」只需要 provider 的这几个字段。
 *
 * 与主应用 `common/utils/modelCapabilities` 的 `ModelAvailabilityProvider`
 * 结构一致 —— 那边对 storage 只是**纯类型 import**，编译后被擦除，
 * 微应用侧拿到的就是同一份实现。
 */
export type AiModelAvailabilityProvider = {
  id: string;
  models?: string[];
  model_enabled?: Record<string, boolean>;
};

/** 派生模型分组需要的 provider 形状（比可用性判定多几个展示字段）。 */
export type AiModelProvider = AiModelAvailabilityProvider & {
  /** 服务商名 —— 分组标题。 */
  name?: string;
  /** 平台标识。 */
  platform?: string;
  /** 是否启用 —— `false` 表示停用，整个服务商不出现。 */
  enabled?: boolean;
};

/** 分组里的一个模型。 */
export type AiModelOption = {
  /** 全局唯一键 —— `providerId::modelName`（两端一致，可直接互相比对）。 */
  id: string;
  /** provider id —— 建会话时作为 `model.id`。 */
  providerId: string;
  /** provider 名 —— 归属分组。 */
  providerName: string;
  /** 模型名 —— 建会话时作为 `model.use_model`。 */
  modelName: string;
};

/** 按服务商分好组的一批模型。 */
export type AiModelGroup = {
  /** 分组键 —— provider id。 */
  key: string;
  /** 分组标题 —— provider 名。 */
  title: string;
  models: AiModelOption[];
};

/** 组合键分隔符 —— `providerId::modelName`。 */
export const AI_MODEL_OPTION_ID_SEPARATOR = '::';

/** 拼出模型项的唯一键。 */
export const buildAiModelOptionId = (providerId: string, modelName: string): string =>
  `${providerId}${AI_MODEL_OPTION_ID_SEPARATOR}${modelName}`;

/**
 * AionCore 不支持 Google Auth —— 那类 provider 的模型跑不了 aionrs 会话，
 * 两端都要把它排除掉。
 */
const UNSUPPORTED_PLATFORM_MARKER = 'gemini-with-google-auth';

/**
 * 从 provider 列表派生「按服务商分组的模型列表」。
 *
 * 过滤规则（两端一致）：
 *
 * 1. `enabled === false` 的服务商整个不出现；
 * 2. 平台是 Google Auth 的服务商不出现（AionCore 不支持）；
 * 3. 没有任何可用模型的 provider 不出现（空分组没有意义）。
 *
 * @param providers provider 列表（`/api/providers` 的返回即可）。
 * @param getAvailableModels 「这个 provider 下哪些模型能用」—— 由调用方注入，
 *   两端都传主应用那份 `getAvailableModels`，规则自然一致。
 *
 * 泛型保留调用方的 provider 形状 —— 主应用传 `IProvider`、微应用传自己的
 * 窄类型，两边都能把 `getAvailableModels` 原样传进来而不必互相转换。
 */
export const buildAiModelGroups = <P extends AiModelProvider>(
  providers: readonly P[],
  getAvailableModels: (provider: P) => string[]
): AiModelGroup[] => {
  const groups: AiModelGroup[] = [];

  for (const provider of providers) {
    if (provider.enabled === false) continue;
    if ((provider.platform ?? '').toLowerCase().includes(UNSUPPORTED_PLATFORM_MARKER)) continue;

    const models = getAvailableModels(provider);
    if (models.length === 0) continue;

    const providerName = provider.name || provider.id;
    groups.push({
      key: provider.id,
      title: providerName,
      models: models.map((modelName) => ({
        id: buildAiModelOptionId(provider.id, modelName),
        providerId: provider.id,
        providerName,
        modelName,
      })),
    });
  }

  return groups;
};

/** 把分组拍平成一张列表 —— 下拉是平铺展示时用。 */
export const flattenAiModelGroups = (groups: readonly AiModelGroup[]): AiModelOption[] =>
  groups.flatMap((group) => group.models);

/**
 * 按**模型名**找第一个匹配项。
 *
 * 助手配置的默认模型记的是模型名（不带 provider），落位时要在这里找回来。
 */
export const findAiModelOptionByModelName = (
  options: readonly AiModelOption[],
  modelName: string | undefined
): AiModelOption | undefined => {
  if (!modelName) return undefined;
  return options.find((option) => option.modelName === modelName);
};
