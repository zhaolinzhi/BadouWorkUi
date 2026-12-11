import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CryptoJS from 'crypto-js';
import { BackendHttpError } from '@/common/adapter/httpBridge';

const listProvidersInvoke = vi.fn();
const createProviderInvoke = vi.fn();
const updateProviderInvoke = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    mode: {
      listProviders: { invoke: listProvidersInvoke },
      createProvider: { invoke: createProviderInvoke },
      updateProvider: { invoke: updateProviderInvoke },
    },
  },
}));

vi.mock('@/renderer/api/config', () => ({
  AIPAAS_BASE_URL: 'http://aipaas.test',
}));

const { NEWAPI_PROVIDER_ID, NEWAPI_PROVIDER_NAME, NEWAPI_BASE_URL, NEWAPI_DEFAULT_MODEL } =
  await import('@/renderer/services/newapi/postLoginBootstrap.constants');

// 用 NUL-padded 模拟 aipaas 加密,保证 decryptNewapiKey 能解出原明文
const SECRET = 'izMNRXR9Cx96fTiE';
const KEY = CryptoJS.enc.Utf8.parse(SECRET);
const IV = CryptoJS.enc.Utf8.parse(SECRET);

function aipaasLikeEncrypt(plain: string): string {
  const data = Buffer.from(plain, 'utf-8');
  const block = 16;
  const target = data.length + (block - (data.length % block));
  const padded = Buffer.alloc(target, 0x00);
  padded.set(data, 0);
  const cipher = CryptoJS.AES.encrypt(CryptoJS.lib.WordArray.create(padded), KEY, {
    iv: IV,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.NoPadding,
  });
  return CryptoJS.enc.Base64.stringify(cipher.ciphertext);
}

type NewapiModule = typeof import('@/renderer/services/newapi/postLoginBootstrap');

let prepareNewapiCredentials: NewapiModule['prepareNewapiCredentials'];
let applyNewapiProvider: NewapiModule['applyNewapiProvider'];

beforeEach(async () => {
  vi.resetModules();
  listProvidersInvoke.mockReset();
  createProviderInvoke.mockReset();
  updateProviderInvoke.mockReset();
  vi.unstubAllGlobals();
  const mod = await import('@/renderer/services/newapi/postLoginBootstrap');
  prepareNewapiCredentials = mod.prepareNewapiCredentials;
  applyNewapiProvider = mod.applyNewapiProvider;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetchOnce(body: unknown, init?: { status?: number; ok?: boolean; empty?: boolean }) {
  const status = init?.status ?? 200;
  const ok = init?.ok ?? true;
  const empty = init?.empty ?? false;
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok,
      status,
      text: async () => (empty ? '' : JSON.stringify(body)),
    })
  );
}

describe('prepareNewapiCredentials — happy path', () => {
  it('decrypts the key and returns it with the "sk-" prefix', async () => {
    const plain = 'sk-zzz-1234567890abcdef';
    stubFetchOnce({ hasOk: true, message: 'ok', bean: { enc: aipaasLikeEncrypt(plain) } });

    await expect(prepareNewapiCredentials('TOKEN')).resolves.toBe(plain);
  });

  it('prepends "sk-" when the decrypted key does not already start with it', async () => {
    const rawPlain = 'abc-1234567890-no-prefix';
    stubFetchOnce({ hasOk: true, message: 'ok', bean: { enc: aipaasLikeEncrypt(rawPlain) } });

    await expect(prepareNewapiCredentials('TOKEN')).resolves.toBe(`sk-${rawPlain}`);
  });

  it('sends the Token header and credentials: include on the aipaas fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ hasOk: true, message: 'ok', bean: { enc: aipaasLikeEncrypt('sk-abc') } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await prepareNewapiCredentials('MY-TOKEN');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/project/newapi/newapikeyqueryaction/maskForCurrent');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Token).toBe('MY-TOKEN');
    expect(init.credentials).toBe('include');
  });

  it('does not touch the local backend — it only talks to AIPAAS', async () => {
    stubFetchOnce({ hasOk: true, message: 'ok', bean: { enc: aipaasLikeEncrypt('sk-abc') } });

    await prepareNewapiCredentials('TOKEN');

    expect(listProvidersInvoke).not.toHaveBeenCalled();
    expect(createProviderInvoke).not.toHaveBeenCalled();
    expect(updateProviderInvoke).not.toHaveBeenCalled();
  });
});

describe('prepareNewapiCredentials — skip paths', () => {
  it('returns null when the user has no key provisioned', async () => {
    stubFetchOnce({ hasOk: true, message: 'ok', bean: { enc: null } });

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
  });

  it('returns null when the aipaas session is not logged in', async () => {
    stubFetchOnce({ hasOk: false, message: '未登录', bean: null });

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
  });

  it('returns null when the response body is empty', async () => {
    stubFetchOnce({}, { empty: true });

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
  });

  it('returns null when the response status is not 2xx', async () => {
    stubFetchOnce({}, { status: 500, ok: false });

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
  });

  it('returns null when the decryption fails', async () => {
    stubFetchOnce({ hasOk: true, message: 'ok', bean: { enc: '!!!not-base64!!!' } });

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
  });

  it('returns null instead of throwing when the network is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(prepareNewapiCredentials('T')).resolves.toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('applyNewapiProvider — writes', () => {
  it('creates the provider when none with id=newapi-default exists', async () => {
    createProviderInvoke.mockResolvedValue({ id: NEWAPI_PROVIDER_ID });

    const merged = await applyNewapiProvider('sk-fresh-1234567890abcdef', [
      {
        id: 'openai',
        api_key: 'sk-openai',
        platform: 'openai',
        name: 'OpenAI',
        base_url: 'https://api.openai.com/v1',
        models: [],
      },
    ]);

    expect(createProviderInvoke).toHaveBeenCalledTimes(1);
    expect(createProviderInvoke).toHaveBeenCalledWith({
      id: NEWAPI_PROVIDER_ID,
      platform: 'new-api',
      name: NEWAPI_PROVIDER_NAME,
      base_url: NEWAPI_BASE_URL,
      api_key: 'sk-fresh-1234567890abcdef',
      models: [NEWAPI_DEFAULT_MODEL],
      enabled: true,
      // base_url 是基础地址(不含 /chat/completions),由后端拼接请求路径
      is_full_url: false,
      model_settings: { [NEWAPI_DEFAULT_MODEL]: { tool_wire_shape: 'open_ai_flat_function' } },
    });
    expect(merged.map((p) => p.id)).toEqual(['openai', NEWAPI_PROVIDER_ID]);
  });

  it('keeps the model list on the merged row even when the server omits it', async () => {
    // The model picker filters out providers without `models`, so a row built
    // from the server response alone would make the system model disappear.
    createProviderInvoke.mockResolvedValue({ id: NEWAPI_PROVIDER_ID });

    const merged = await applyNewapiProvider('sk-fresh-1234567890abcdef', []);

    const provider = merged.find((p) => p.id === NEWAPI_PROVIDER_ID);
    expect(provider?.models).toEqual([NEWAPI_DEFAULT_MODEL]);
    expect(provider?.name).toBe(NEWAPI_PROVIDER_NAME);
  });

  it('updates the api_key when the stored one differs', async () => {
    updateProviderInvoke.mockResolvedValue({ id: NEWAPI_PROVIDER_ID });

    const merged = await applyNewapiProvider('sk-new-rotated-key-12345', [
      {
        id: NEWAPI_PROVIDER_ID,
        api_key: 'sk-old-stale-key-9999',
        platform: 'new-api',
        name: NEWAPI_PROVIDER_NAME,
        base_url: NEWAPI_BASE_URL,
        models: [NEWAPI_DEFAULT_MODEL],
      },
    ]);

    expect(createProviderInvoke).not.toHaveBeenCalled();
    expect(updateProviderInvoke).toHaveBeenCalledWith({
      id: NEWAPI_PROVIDER_ID,
      api_key: 'sk-new-rotated-key-12345',
    });
    expect(merged[0].api_key).toBe('sk-new-rotated-key-12345');
  });

  it('backfills tool_wire_shape when the stored provider has the same key but no model_settings', async () => {
    updateProviderInvoke.mockResolvedValue({ id: NEWAPI_PROVIDER_ID });

    const merged = await applyNewapiProvider('sk-dup-1234567890abcdef', [
      {
        id: NEWAPI_PROVIDER_ID,
        api_key: 'sk-dup-1234567890abcdef',
        platform: 'new-api',
        name: NEWAPI_PROVIDER_NAME,
        base_url: NEWAPI_BASE_URL,
        models: [NEWAPI_DEFAULT_MODEL],
        // 注意: 故意没设 model_settings,模拟老数据
      },
    ]);

    expect(createProviderInvoke).not.toHaveBeenCalled();
    expect(updateProviderInvoke).toHaveBeenCalledWith({
      id: NEWAPI_PROVIDER_ID,
      model_settings: { [NEWAPI_DEFAULT_MODEL]: { tool_wire_shape: 'open_ai_flat_function' } },
    });
    expect(merged[0].model_settings?.[NEWAPI_DEFAULT_MODEL]?.tool_wire_shape).toBe('open_ai_flat_function');
  });

  it('treats 409 from createProvider as success', async () => {
    createProviderInvoke.mockRejectedValue(
      new BackendHttpError({ method: 'POST', path: '/api/providers', status: 409, body: { code: 'id_conflict' } })
    );

    const merged = await applyNewapiProvider('sk-conflict-1234567890', []);

    expect(merged.find((p) => p.id === NEWAPI_PROVIDER_ID)?.models).toEqual([NEWAPI_DEFAULT_MODEL]);
  });
});

describe('applyNewapiProvider — no-ops and failures', () => {
  it('writes nothing when the stored provider already matches', async () => {
    const providers = [
      {
        id: NEWAPI_PROVIDER_ID,
        api_key: 'sk-zzz-1234567890abcdef',
        platform: 'new-api',
        name: NEWAPI_PROVIDER_NAME,
        base_url: NEWAPI_BASE_URL,
        models: [NEWAPI_DEFAULT_MODEL],
        model_settings: { [NEWAPI_DEFAULT_MODEL]: { tool_wire_shape: 'open_ai_flat_function' } },
      },
    ];

    const merged = await applyNewapiProvider('sk-zzz-1234567890abcdef', providers);

    expect(createProviderInvoke).not.toHaveBeenCalled();
    expect(updateProviderInvoke).not.toHaveBeenCalled();
    expect(merged).toEqual(providers);
  });

  it('returns the untouched list when the backend write fails', async () => {
    createProviderInvoke.mockRejectedValue(new Error('backend down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const merged = await applyNewapiProvider('sk-net-1234', []);

    expect(merged).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it('returns the untouched list when the model_settings backfill fails', async () => {
    updateProviderInvoke.mockRejectedValue(new Error('backfill failed'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const merged = await applyNewapiProvider('sk-zzz-1234567890abcdef', [
      {
        id: NEWAPI_PROVIDER_ID,
        api_key: 'sk-zzz-1234567890abcdef',
        platform: 'new-api',
        name: NEWAPI_PROVIDER_NAME,
        base_url: NEWAPI_BASE_URL,
        models: [NEWAPI_DEFAULT_MODEL],
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(warn.mock.calls[0][0]).toContain('model_settings backfill failed');
  });

  it('treats a missing provider list as an empty one', async () => {
    createProviderInvoke.mockResolvedValue({ id: NEWAPI_PROVIDER_ID });

    const merged = await applyNewapiProvider('sk-abc', undefined as never);

    expect(createProviderInvoke).toHaveBeenCalledTimes(1);
    expect(merged).toHaveLength(1);
  });
});
