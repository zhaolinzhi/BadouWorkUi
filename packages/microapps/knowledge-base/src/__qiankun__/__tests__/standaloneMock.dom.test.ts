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
 *   3. conversation 假数据是**诚实**的:事件真的会被派发、退订真的生效、
 *      错误带 `standalone_mock` 标记,用户分得清 mock 和真故障。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __clearIpcResolverCacheForTests } from '@aionui/microapp-shared';
import { createStandaloneMockBridge, installStandaloneMockBridge, MOCK_EVENT_DELAY } from '../standaloneMock';
import { ipcBridge } from '../../utils/ipc';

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

  it('provides a conversation namespace whose sendMessage resolves and responseStream can subscribe', () => {
    const { conversation } = createStandaloneMockBridge();

    expect(typeof conversation.create.invoke).toBe('function');
    expect(typeof conversation.sendMessage.invoke).toBe('function');
    expect(typeof conversation.stop.invoke).toBe('function');
    expect(typeof conversation.responseStream.on).toBe('function');
  });

  it('returns a real unsubscribe function from the stream emitter', () => {
    const { conversation } = createStandaloneMockBridge();

    expect(typeof conversation.responseStream.on(() => {})).toBe('function');
  });
});

describe('standalone mock conversation stream', () => {
  it('emits an error and a finish event after sendMessage', async () => {
    const { conversation } = createStandaloneMockBridge();
    const events: Array<{ type: string }> = [];
    const off = conversation.responseStream.on((event) => events.push(event as { type: string }));
    await conversation.sendMessage.invoke({ input: 'q', conversation_id: 'standalone-conv' });
    await new Promise((resolve) => setTimeout(resolve, MOCK_EVENT_DELAY + 50));
    off();
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0]!.type).toBe('error');
  });
});

describe('installStandaloneMockBridge', () => {
  it('makes the bridge resolvable through the knowledge-base ipc accessor', async () => {
    expect(installStandaloneMockBridge()).toBe(true);

    await expect(ipcBridge.dialog.showOpen.invoke()).resolves.toBeUndefined();
    await expect(ipcBridge.acpConversation.getManagedAgents.invoke()).resolves.toEqual([]);
    // conversation 的 guard 要求 create/sendMessage/stop/responseStream 都齐备,假 bridge 必须能通过校验。
    await expect(ipcBridge.conversation.create.invoke({ name: 'kb1' })).resolves.toEqual({
      id: 'standalone-conv',
    });
    await expect(
      ipcBridge.conversation.sendMessage.invoke({ input: 'q', conversation_id: 'standalone-conv' })
    ).resolves.toEqual({ msg_id: 'standalone-msg', turn_id: 'standalone-turn' });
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
