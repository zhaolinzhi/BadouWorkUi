import { AIPAAS_BASE_URL } from '@/renderer/api/config';
import type { BackendHttpError } from '@/common/adapter/httpBridge';
import { isBackendHttpError } from '@/common/adapter/httpBridge';
import { ipcBridge } from '@/common';
import type { IProvider } from '@/common/config/storage';
import { decryptNewapiKey } from '@/renderer/utils/crypto';
import {
  NEWAPI_BASE_URL,
  NEWAPI_DEFAULT_MODEL,
  NEWAPI_DEFAULT_MODEL_SETTINGS,
  NEWAPI_MASK_FOR_CURRENT_PATH,
  NEWAPI_PROVIDER_ID,
  NEWAPI_PROVIDER_NAME,
} from './postLoginBootstrap.constants';

type MaskForCurrentResponse = {
  hasOk: boolean;
  message: string;
  bean?: { enc: string | null } | null;
};

/**
 * GET /project/newapi/newapikeyqueryaction/maskForCurrent — 取当前登录用户的 NewAPI Key AES 密文。
 * 鉴权走 AIPAAS cookie(session)+ 显式 Token 头(与 useKnowledgeBaseList 同款)。
 *
 * 返回密文;若用户未开通 / 未登录 / 接口报错 / 响应为空,返回 null(由调用方静默处理)。
 * fetch 自身抛错(网络异常)会让错误冒到外层 catch,触发 console.warn — 与 spec §4 一致。
 */
async function fetchMaskForCurrent(token: string): Promise<string | null> {
  const resp = await fetch(`${AIPAAS_BASE_URL}${NEWAPI_MASK_FOR_CURRENT_PATH}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Token: token, Accept: 'application/json' },
  });
  if (!resp.ok) return null;
  const text = await resp.text();
  if (!text.trim()) return null;
  try {
    const json = JSON.parse(text) as MaskForCurrentResponse;
    if (!json.hasOk) return null;
    return json.bean?.enc ?? null;
  } catch {
    return null;
  }
}

/**
 * 给 NewAPI key 补 `sk-` 前缀(若已存在则不重复加)。
 * 之所以补前缀:NewAPI 兼容 OpenAI,`Authorization: Bearer sk-xxx` 协议要求 `sk-` 前缀。
 * aipaas 后端解密出来的明文可能不带这个前缀,这里补齐再保存。
 */
function ensureSkPrefix(rawKey: string): string {
  return rawKey.startsWith('sk-') ? rawKey : `sk-${rawKey}`;
}

/**
 * 登录后自动建 NewAPI provider 的**第一段(只走外网)**。
 *
 * 取当前用户的 NewAPI Key 密文 → 解密 → 补 `sk-` 前缀,返回明文 key。
 *
 * 这一段不碰本地后端,所以调用方可以在账号切换(主进程会重启 backend,耗时数秒)
 * **之前**就发起它:外网往返和后端重启重叠,而不是串行地排在重启后面。
 * 这是"系统模型"(默认 / deepseek-v4-flash)迟迟不出现在模型下拉里的主要原因之一。
 *
 * 任何失败都返回 null,**绝不抛异常** —— 调用方在登录流程里 await 它,
 * 抛出去会被当成"账号切换失败"上报给用户,而账号切换其实已经成功了。
 */
export async function prepareNewapiCredentials(token: string): Promise<string | null> {
  try {
    const enc = await fetchMaskForCurrent(token);
    if (!enc) return null;

    const rawKey = decryptNewapiKey(enc);
    if (!rawKey) return null;

    return ensureSkPrefix(rawKey);
  } catch (e) {
    console.warn('[newapi-postlogin] failed to prepare credentials:', e);
    return null;
  }
}

/**
 * 登录后自动建 NewAPI provider 的**第二段(只走本地后端)**。
 *
 * 以 `providers`(原始 provider 列表,即 `GET /api/providers` 的返回)为基准:
 *   - 找到 id='newapi-default' 且 api_key 相同 → 检查 model_settings 是否缺
 *     tool_wire_shape,缺则回填;不写 provider
 *   - 找到但 api_key 不同(轮换) → updateProvider(仅更新 api_key)
 *   - 没找到 → createProvider
 *
 * 返回合并后的完整 provider 列表,交给调用方直接写进 UI 缓存 ——
 * 不再走 `mutate(key)` 触发整表重拉(那会再多一次本地往返,而且列表要等它回来才更新)。
 *
 * 新行用本地常量拼,而不是用后端回显:模型下拉会过滤掉没有 `models` 的
 * provider(`useModelProviderList`),后端不一定把每个字段都回传。
 *
 * 任意步骤失败都不抛异常,列表原样返回。
 */
export async function applyNewapiProvider(apiKey: string, providers: readonly IProvider[]): Promise<IProvider[]> {
  const list: IProvider[] = Array.isArray(providers) ? [...providers] : [];
  const existing = list.find((provider) => provider.id === NEWAPI_PROVIDER_ID);

  const buildRow = (): IProvider => ({
    id: NEWAPI_PROVIDER_ID,
    platform: 'new-api',
    name: NEWAPI_PROVIDER_NAME,
    base_url: NEWAPI_BASE_URL,
    api_key: apiKey,
    models: [NEWAPI_DEFAULT_MODEL],
    enabled: true,
    // base_url 是基础地址(不含 /chat/completions),由后端拼接请求路径
    is_full_url: false,
    model_settings: {
      [NEWAPI_DEFAULT_MODEL]: NEWAPI_DEFAULT_MODEL_SETTINGS,
    },
  });

  const upsert = (provider: IProvider): IProvider[] => {
    const index = list.findIndex((item) => item.id === provider.id);
    if (index === -1) return [...list, provider];
    const next = [...list];
    next[index] = { ...next[index], ...provider };
    return next;
  };

  try {
    if (!existing) {
      try {
        await ipcBridge.mode.createProvider.invoke({
          id: NEWAPI_PROVIDER_ID,
          platform: 'new-api',
          name: NEWAPI_PROVIDER_NAME,
          base_url: NEWAPI_BASE_URL,
          api_key: apiKey,
          models: [NEWAPI_DEFAULT_MODEL],
          enabled: true,
          is_full_url: false,
          model_settings: {
            [NEWAPI_DEFAULT_MODEL]: NEWAPI_DEFAULT_MODEL_SETTINGS,
          },
        });
      } catch (e) {
        // 409 = 同 id 已存在(并发/竞态),按成功处理
        if (!isBackendHttpError(e) || (e as BackendHttpError).status !== 409) throw e;
      }
      return upsert(buildRow());
    }

    if (existing.api_key !== apiKey) {
      // key 不一样 → 用新 key 更新(只改 api_key,其它字段不动)
      await ipcBridge.mode.updateProvider.invoke({
        id: NEWAPI_PROVIDER_ID,
        api_key: apiKey,
      });
      return upsert({ ...existing, api_key: apiKey });
    }

    // 同 key 命中: 检查 model_settings 是否缺 tool_wire_shape,缺则回填
    const currentSettings = existing.model_settings?.[NEWAPI_DEFAULT_MODEL];
    if (!currentSettings?.tool_wire_shape) {
      try {
        await ipcBridge.mode.updateProvider.invoke({
          id: NEWAPI_PROVIDER_ID,
          model_settings: { [NEWAPI_DEFAULT_MODEL]: NEWAPI_DEFAULT_MODEL_SETTINGS },
        });
        return upsert({
          ...existing,
          model_settings: {
            ...existing.model_settings,
            [NEWAPI_DEFAULT_MODEL]: NEWAPI_DEFAULT_MODEL_SETTINGS,
          },
        });
      } catch (e) {
        // 回填失败不阻塞登录主流程
        console.warn('[newapi-postlogin] model_settings backfill failed:', e);
      }
    }
    return list;
  } catch (e) {
    console.warn('[newapi-postlogin] failed to apply provider:', e);
    return list;
  }
}
