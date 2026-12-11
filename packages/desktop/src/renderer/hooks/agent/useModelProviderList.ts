import { ipcBridge } from '@/common';
import { GOOGLE_AUTH_PROVIDER_ID } from '@/common/config/constants';
import type { IProvider } from '@/common/config/storage';
import { getAvailableModels as getAvailableModelsForProvider } from '@/common/utils/modelCapabilities';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import useSWR, { mutate, type SWRConfiguration } from 'swr';
import { useGoogleAuthModels } from './useGoogleAuthModels';

export interface ModelProviderListResult {
  providers: IProvider[];
  getAvailableModels: (provider: IProvider) => string[];
  formatModelLabel: (provider: { platform?: string } | undefined, modelName?: string) => string;
}

export const PROVIDERS_SWR_KEY = 'providers';

// Provider config is local application state. Keep it stable after the initial
// load and refresh only through explicit mutate() calls after CRUD operations.
export const PROVIDERS_SWR_OPTIONS: SWRConfiguration<IProvider[], Error> = {
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  shouldRetryOnError: false,
};

export const fetchProviders = async (): Promise<IProvider[]> => {
  return (await ipcBridge.mode.listProviders.invoke()) ?? [];
};

/**
 * Publish a provider list to the cache without a network round-trip.
 *
 * `revalidate: false` means the cache is written and the mounted hooks
 * re-render, but no second `GET /api/providers` is issued — the list the
 * caller already has is authoritative. The settings modal uses the same
 * pattern for its optimistic writes.
 *
 * The value must be the RAW list (what `listProviders` returns), not the
 * filtered one: the filter drops providers that are disabled or have no
 * usable model, and the cache is the only place they stay visible.
 */
export const writeProvidersCache = async (providers: IProvider[]): Promise<void> => {
  await mutate(PROVIDERS_SWR_KEY, providers, { revalidate: false });
};

export const useProvidersQuery = () => {
  return useSWR<IProvider[]>(PROVIDERS_SWR_KEY, fetchProviders, PROVIDERS_SWR_OPTIONS);
};

/**
 * Shared hook that builds the provider list (including Google Auth)
 * and exposes helpers consumed by both conversation and channel settings.
 */
export const useModelProviderList = (): ModelProviderListResult => {
  const { isGoogleAuth } = useGoogleAuthModels();

  const { data: modelConfig } = useProvidersQuery();

  // 过滤逻辑收敛到 `@/common/utils/modelCapabilities` —— 知识库微应用的模型下拉
  // 要用同一份规则（它拿不到 renderer 的模块）。那边的缓存 key 含 models 与
  // model_enabled，配置一变 key 就变，缓存自然失效。
  const getAvailableModels = useCallback((provider: IProvider): string[] => {
    return getAvailableModelsForProvider(provider);
  }, []);

  const providers = useMemo(() => {
    let list: IProvider[] = Array.isArray(modelConfig) ? modelConfig : [];
    // 过滤掉被禁用的 provider（默认为启用）
    list = list.filter((p) => p.enabled !== false);

    if (isGoogleAuth) {
      const googleProvider: IProvider = {
        id: GOOGLE_AUTH_PROVIDER_ID,
        name: 'Gemini Google Auth',
        platform: 'gemini-with-google-auth',
        base_url: '',
        api_key: '',
        model: [],
        capabilities: [{ type: 'text' }, { type: 'vision' }, { type: 'function_calling' }],
        enabled: true, // Google Auth provider 始终启用
      } as unknown as IProvider;
      list = [googleProvider, ...list];
    }
    // 过滤掉没有可用模型的 provider
    return list.filter((p) => getAvailableModels(p).length > 0);
  }, [getAvailableModels, isGoogleAuth, modelConfig]);

  const formatModelLabel = useCallback((_provider: { platform?: string } | undefined, modelName?: string) => {
    if (!modelName) return '';
    return modelName;
  }, []);

  return { providers, getAvailableModels, formatModelLabel };
};
