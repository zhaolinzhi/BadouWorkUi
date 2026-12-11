/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IProvider } from '@/common/config/storage';
import { getAvailableModels } from '@/common/utils/modelCapabilities';

/**
 * Get all available primary models for a provider.
 *
 * 实现收敛到 `@/common/utils/modelCapabilities` —— 知识库微应用的模型下拉要用
 * 同一份过滤规则（它拿不到 renderer 的模块），两边共用一份实现才不会漂移。
 */
export { getAvailableModels };

/**
 * Check if a provider has any available primary conversation models (efficient version).
 * @param provider - Provider configuration
 * @returns true if the provider has available models
 */
export const hasAvailableModels = (provider: IProvider): boolean => {
  return getAvailableModels(provider).length > 0;
};
