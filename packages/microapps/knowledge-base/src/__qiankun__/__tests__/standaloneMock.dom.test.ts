/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone 内存假 bridge 的单测
 *
 * 覆盖三件事:
 *   1. 假 bridge 的语义跟宿主那侧对齐(取消选择 / 读不到图片 / 不跳外部浏览器 /
 *      没有 agent 目录);
 *   2. 装上之后,`utils/ipc.ts` 的 resolver 能真的拿到它 ——
 *      这是「standalone dev 不再整页崩掉」的关键一环;
 *   3. kbChat 假数据是**诚实**的:事件真的会被派发、退订真的生效、
 *      错误带 `standalone_mock` 标记,用户分得清 mock 和真故障。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __clearIpcResolverCacheForTests } from '@aionui/microapp-shared';
import {
  createStandaloneMockBridge,
  installStandaloneChatStreamMock,
  installStandaloneMockBridge,
} from '../standaloneMock';
import { ipcBridge } from '../../utils/ipc';

/** mock 内部用来推迟事件派发的延时(毫秒)。 */
const MOCK_EVENT_DELAY = 50;

beforeEach(() => {
  __clearIpcResolverCacheForTests();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).ipcBridge;
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).ipcBridge;
});

describe('createStandaloneMockBridge', () => {
  it('treats the file picker as cancelled', async () => {
    const { dialog } = createStandaloneMockBridge();

    await expect(dialog.showOpen.invoke()).resolves.toBeUndefined();
  });

  it('reports that no local image can be read', async () => {
    const { fs } = createStandaloneMockBridge();

    await expect(fs.getImageBase64.invoke({ path: '/tmp/a.png' })).resolves.toBeNull();
  });

  it('keeps the user on the page when openExternal is called', async () => {
    const { shell } = createStandaloneMockBridge();

    await shell.openExternal.invoke('https://example.com');

    expect(console.info).toHaveBeenCalledWith(
      '[knowledge-base standalone dev] openExternal ignored:',
      'https://example.com'
    );
  });

  it('reports an empty agent directory', async () => {
    const { acpConversation } = createStandaloneMockBridge();

    await expect(acpConversation.getManagedAgents.invoke()).resolves.toEqual([]);
  });

  it('provides a kbChat namespace whose send resolves and emitters can subscribe', () => {
    const { kbChat } = createStandaloneMockBridge();

    expect(typeof kbChat.send.invoke).toBe('function');
    expect(typeof kbChat.streamChunk.on).toBe('function');
    expect(typeof kbChat.streamEnd.on).toBe('function');
    expect(typeof kbChat.streamError.on).toBe('function');
  });

  it('returns a real unsubscribe function from every emitter', () => {
    const { kbChat } = createStandaloneMockBridge();

    expect(typeof kbChat.streamChunk.on(() => {})).toBe('function');
    expect(typeof kbChat.streamEnd.on(() => {})).toBe('function');
    expect(typeof kbChat.streamError.on(() => {})).toBe('function');
  });
});

describe('standalone mock kbChat emitters', () => {
  it('stops delivering events after unsubscribe', async () => {
    vi.useFakeTimers();
    const { kbChat } = createStandaloneMockBridge();
    const onEnd = vi.fn();
    const off = kbChat.streamEnd.on(onEnd);

    off();

    await kbChat.send.invoke({
      requestId: 'r-off',
      kbId: 'kb1',
      question: 'q',
      threadId: 't1',
      token: 'token',
    });
    vi.advanceTimersByTime(MOCK_EVENT_DELAY + 10);

    expect(onEnd).not.toHaveBeenCalled();
  });

  it('reports a marked mock error and ends the stream after send', async () => {
    vi.useFakeTimers();
    const { kbChat } = createStandaloneMockBridge();
    const onError = vi.fn();
    const onEnd = vi.fn();
    kbChat.streamError.on(onError);
    kbChat.streamEnd.on(onEnd);

    await kbChat.send.invoke({
      requestId: 'r-send',
      kbId: 'kb1',
      question: 'q',
      threadId: 't1',
      token: 'token',
    });
    vi.advanceTimersByTime(MOCK_EVENT_DELAY + 10);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({
      requestId: 'r-send',
      code: 'standalone_mock',
    });
    expect(typeof onError.mock.calls[0][0].message).toBe('string');
    expect(onError.mock.calls[0][0].message.length).toBeGreaterThan(0);

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ requestId: 'r-send', reason: 'error' });
  });

  it('never emits stream chunks — the mock has no real answer', async () => {
    vi.useFakeTimers();
    const { kbChat } = createStandaloneMockBridge();
    const onChunk = vi.fn();
    kbChat.streamChunk.on(onChunk);

    await kbChat.send.invoke({
      requestId: 'r-chunk',
      kbId: 'kb1',
      question: 'q',
      threadId: 't1',
      token: 'token',
    });
    vi.advanceTimersByTime(MOCK_EVENT_DELAY + 10);

    expect(onChunk).not.toHaveBeenCalled();
  });

  it('ends the stream as aborted when abort is invoked', async () => {
    vi.useFakeTimers();
    const { kbChat } = createStandaloneMockBridge();
    const onEnd = vi.fn();
    kbChat.streamEnd.on(onEnd);

    await kbChat.abort.invoke({ requestId: 'r-abort' });
    vi.advanceTimersByTime(MOCK_EVENT_DELAY + 10);

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ requestId: 'r-abort', reason: 'aborted' });
  });

  it('does not report a mock error for a request that was aborted first', async () => {
    vi.useFakeTimers();
    const { kbChat } = createStandaloneMockBridge();
    const onError = vi.fn();
    kbChat.streamError.on(onError);

    await kbChat.send.invoke({
      requestId: 'r-then-abort',
      kbId: 'kb1',
      question: 'q',
      threadId: 't1',
      token: 'token',
    });
    await kbChat.abort.invoke({ requestId: 'r-then-abort' });
    vi.advanceTimersByTime(MOCK_EVENT_DELAY + 10);

    expect(onError).not.toHaveBeenCalled();
  });
});

describe('installStandaloneChatStreamMock', () => {
  const CHAT_URL = 'https://aipaas.test/project/aiknowledge/aiknowledgebasechat/chatStream?knowledgeBaseId=kb1';

  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).__kbStandaloneChatMock;
    vi.unstubAllGlobals();
  });

  it('问答流请求被换成一段带「模拟数据」标记的 SSE', async () => {
    const original = vi.fn(async () => new Response('real'));
    vi.stubGlobal('fetch', original);

    expect(installStandaloneChatStreamMock()).toBe(true);

    const response = await window.fetch(CHAT_URL);
    const text = await response.text();

    // 结束标记原样
    expect(text).toContain('data: Data pushed successfully.');
    // 思考帧带 event 字段
    expect(text).toContain('event: thinking');
    // 正文帧是 base64(JSON) —— 解开能看到打标的模拟内容
    const decoded = text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice('data: '.length))
      .filter((data) => data !== 'Data pushed successfully.')
      .map((data) => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))))
      .join('');
    expect(decoded).toContain('模拟数据');
    expect(decoded).toContain('https://example.com');
    // 原 fetch 没被调用
    expect(original).not.toHaveBeenCalled();
  });

  it('非问答流的请求照常发给原 fetch', async () => {
    const original = vi.fn(async () => new Response('real'));
    vi.stubGlobal('fetch', original);

    installStandaloneChatStreamMock();
    await window.fetch('https://aipaas.test/api/docs');

    expect(original).toHaveBeenCalledTimes(1);
  });

  it('重复安装只装一次', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('real'))
    );

    expect(installStandaloneChatStreamMock()).toBe(true);
    const patched = window.fetch;
    expect(installStandaloneChatStreamMock()).toBe(false);
    expect(window.fetch).toBe(patched);
  });
});

describe('installStandaloneMockBridge', () => {
  it('makes the bridge resolvable through the knowledge-base ipc accessor', async () => {
    expect(installStandaloneMockBridge()).toBe(true);

    await expect(ipcBridge.dialog.showOpen.invoke()).resolves.toBeUndefined();
    await expect(ipcBridge.acpConversation.getManagedAgents.invoke()).resolves.toEqual([]);
    // kbChat 的 guard 要求 send/abort/三个 emitter 都齐备,假 bridge 必须能通过校验。
    await expect(
      ipcBridge.kbChat.send.invoke({
        requestId: 'r1',
        kbId: 'kb1',
        question: 'q',
        threadId: 't1',
        token: 'token',
      })
    ).resolves.toEqual({ requestId: 'r1', ok: true });
  });

  it('does not overwrite a bridge the host already installed', () => {
    const hostBridge = { showOpen: { invoke: vi.fn() } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).ipcBridge = { dialog: hostBridge };

    expect(installStandaloneMockBridge()).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.dialog).toBe(hostBridge);
  });

  it('is idempotent — installing twice keeps the first bridge', async () => {
    installStandaloneMockBridge();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const first = (window as any).ipcBridge.dialog;

    installStandaloneMockBridge();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.dialog).toBe(first);
  });
});
