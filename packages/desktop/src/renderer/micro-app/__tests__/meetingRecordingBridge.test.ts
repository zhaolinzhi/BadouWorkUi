/**
 * @vitest-environment node
 *
 * 会议录音 bridge 的 URL / 方法 / multipart 字段名契约。
 *
 * 测的是 `common/adapter/ipcBridge.ts` 里 `meetingRecording` 那几个入口 ——
 * 它们是微应用取音频字节的唯一通道,URL 或 multipart 字段名错了后端就收不到。
 * 字段名 `file` 由后端写死(`aionui-meeting-recording/src/routes.rs` 只取名为
 * `file` 的字段,少了它返回 400)。
 *
 * 放在 `micro-app/__tests__/` 而不是 `tests/unit/common-adapter/`:后者已经
 * 有 12 个直接子项(超过 ≤10 的约定),再加一个只会让既有违规更糟。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

type HttpCall = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  form?: FormData;
};

const httpBridgeMocks = vi.hoisted(() => {
  const calls: HttpCall[] = [];
  const provider =
    (method: HttpCall['method']) =>
    <Data, Params = undefined>(path: string | ((params: Params) => string), mapBody?: (params: Params) => unknown) => ({
      provider: vi.fn(),
      invoke: vi.fn(async (params?: Params) => {
        const resolvedPath = typeof path === 'function' ? path(params as Params) : path;
        calls.push({
          method,
          path: resolvedPath,
          body: mapBody && params !== undefined ? mapBody(params as Params) : undefined,
        });
        return { active_run: null } as Data;
      }),
    });
  const emitter = () => ({ on: vi.fn(() => vi.fn()), emit: vi.fn() });

  return {
    calls,
    httpGet: provider('GET'),
    httpPost: provider('POST'),
    httpPut: provider('PUT'),
    httpPatch: provider('PATCH'),
    httpDelete: provider('DELETE'),
    httpPutFormData: <Data, Params>(
      path: string | ((params: Params) => string),
      buildBody: (params: Params) => FormData,
      mapHeaders?: (params: Params) => Record<string, string> | undefined
    ) => ({
      provider: vi.fn(),
      invoke: vi.fn(async (params: Params) => {
        const resolvedPath = typeof path === 'function' ? path(params) : path;
        calls.push({ method: 'PUT', path: resolvedPath, form: buildBody(params) });
        return { index: 0, duration_ms: 0, status: 'pending' } as Data;
      }),
    }),
    httpGetBlob: <Params>(path: string | ((params: Params) => string)) => ({
      provider: vi.fn(),
      invoke: vi.fn(async (params: Params) => {
        const resolvedPath = typeof path === 'function' ? path(params) : path;
        calls.push({ method: 'GET', path: resolvedPath });
        return new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
      }),
    }),
    httpRequest: vi.fn(),
    stubProvider: vi.fn((name: string, defaultValue: unknown) => ({
      provider: vi.fn(),
      invoke: vi.fn(async () => defaultValue),
    })),
    withResponseMap: vi.fn(
      (
        inner: { provider: unknown; invoke: (params?: unknown) => Promise<unknown> },
        map: (raw: unknown) => unknown
      ) => ({
        provider: inner.provider,
        invoke: vi.fn(async (params?: unknown) => map(await inner.invoke(params))),
      })
    ),
    wsEmitter: vi.fn(emitter),
    wsMappedEmitter: vi.fn(emitter),
    stubEmitter: vi.fn(emitter),
  };
});

vi.mock('@/common/adapter/httpBridge', () => httpBridgeMocks);

vi.mock('@/common/platform/bridge', () => ({
  bridge: {
    buildProvider: vi.fn(() => ({
      provider: vi.fn(),
      invoke: vi.fn(),
    })),
    buildEmitter: vi.fn(() => ({
      on: vi.fn(() => vi.fn()),
      emit: vi.fn(),
    })),
  },
}));

describe('ipcBridge meetingRecording adapter', () => {
  beforeEach(() => {
    httpBridgeMocks.calls.length = 0;
  });

  it('uploadChunk PUTs to the chunk endpoint of the recording', async () => {
    const { meetingRecording } = await import('@/common/adapter/ipcBridge');

    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
    await meetingRecording.uploadChunk.invoke({ recordingId: 'mr_1', chunkIndex: 2, blob });

    const call = httpBridgeMocks.calls.at(-1);
    expect(call?.method).toBe('PUT');
    expect(call?.path).toBe('/api/meeting-recordings/mr_1/chunks/2');
  });

  it('uploadChunk sends the audio in a multipart field named "file"', async () => {
    const { meetingRecording } = await import('@/common/adapter/ipcBridge');

    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' });
    await meetingRecording.uploadChunk.invoke({ recordingId: 'mr_1', chunkIndex: 0, blob });

    const form = httpBridgeMocks.calls.at(-1)?.form;
    expect(form).toBeInstanceOf(FormData);
    expect(form?.get('file')).toBeInstanceOf(Blob);
  });

  it('chunkBytes GETs the chunk bytes of the recording', async () => {
    const { meetingRecording } = await import('@/common/adapter/ipcBridge');

    await meetingRecording.chunkBytes.invoke({ id: 'mr_1', chunkIndex: 3 });

    const call = httpBridgeMocks.calls.at(-1);
    expect(call?.method).toBe('GET');
    expect(call?.path).toBe('/api/meeting-recordings/mr_1/chunks/3');
  });

  it('create posts the recording metadata', async () => {
    const { meetingRecording } = await import('@/common/adapter/ipcBridge');

    await meetingRecording.create.invoke({ name: '录音', mime_type: 'audio/webm', duration_ms: 1000 });

    expect(httpBridgeMocks.calls).toContainEqual({
      method: 'POST',
      path: '/api/meeting-recordings',
      body: { name: '录音', mime_type: 'audio/webm', duration_ms: 1000 },
    });
  });
});
