/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone 内存假 bridge 的单测
 *
 * 覆盖两件事:
 *   1. 假 bridge 的行为跟宿主那侧对齐(列表 / 详情 / 建 / 删 / 转写 / 取消);
 *   2. 装上之后,`__qiankun__/ipc.ts` 的 resolver 能真的拿到它 ——
 *      这是「standalone dev 不再整页崩掉」的关键一环。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStandaloneMockBridge, installStandaloneMockBridge } from '../standaloneMock';

/** 种子录音的 id,见 `standaloneMock.ts` 的 `createSeedRecordings`。 */
const SEED_ID = 'mr_mock_1';

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).ipcBridge;
});

describe('createStandaloneMockBridge — 列表 / 详情 / 删除', () => {
  it('lists the seeded recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    const list = await meetingRecording.list.invoke();

    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(SEED_ID);
    expect(list[0].chunks[0].status).toBe('transcribed');
  });

  it('hands out copies so callers cannot mutate the stored recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    const list = await meetingRecording.list.invoke();
    list[0].chunks[0].transcription = 'tampered';

    const again = await meetingRecording.list.invoke();
    expect(again[0].chunks[0].transcription).not.toBe('tampered');
  });

  it('returns the seeded recording via get', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    const got = await meetingRecording.get.invoke({ id: SEED_ID });

    expect(got.id).toBe(SEED_ID);
    expect(got.chunks[0].status).toBe('transcribed');
  });

  it('rejects getting an unknown recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    await expect(meetingRecording.get.invoke({ id: 'nope' })).rejects.toThrow(/not found/);
  });

  it('deletes a recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    await meetingRecording.delete.invoke({ id: SEED_ID });

    expect((await meetingRecording.list.invoke()).map((r) => r.id)).not.toContain(SEED_ID);
  });

  it('ignores deleting an unknown recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    await expect(meetingRecording.delete.invoke({ id: 'nope' })).resolves.toBeUndefined();
    expect(await meetingRecording.list.invoke()).toHaveLength(1);
  });
});

describe('createStandaloneMockBridge — 建记录', () => {
  it('adds a created recording with the backend-assigned id', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    const created = await meetingRecording.create.invoke({
      name: 'New recording',
      mime_type: 'audio/webm',
      duration_ms: 2000,
    });

    expect(created.id).toMatch(/^mr_/);
    const list = await meetingRecording.list.invoke();
    expect(list.map((r) => r.id)).toContain(created.id);
    expect(list[0].name).toBe('New recording');
    expect(list[0].durationMs).toBe(2000);
    expect(list[0].chunks).toEqual([]);
  });
});

describe('createStandaloneMockBridge — 转写', () => {
  it('rejects transcribing an unknown recording', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    await expect(meetingRecording.transcribe.invoke({ id: 'nope' })).rejects.toThrow(/not found/);
  });

  it('marks the chunks as transcribed', async () => {
    const { meetingRecording } = createStandaloneMockBridge();
    const { id } = await meetingRecording.create.invoke({
      name: 'New recording',
      mime_type: 'audio/webm',
      duration_ms: 0,
    });

    await meetingRecording.transcribe.invoke({ id });

    const saved = (await meetingRecording.list.invoke()).find((r) => r.id === id);
    expect(saved?.chunks).toEqual([]);
    // 种子录音的片被同步置为已转写。
    const seed = (await meetingRecording.list.invoke()).find((r) => r.id === SEED_ID);
    expect(seed?.chunks.every((c) => c.status === 'transcribed')).toBe(true);
  });
});

describe('createStandaloneMockBridge — 取消转写', () => {
  it('resolves without touching anything', async () => {
    const { meetingRecording } = createStandaloneMockBridge();

    await expect(meetingRecording.cancelTranscribe.invoke({ id: SEED_ID })).resolves.toBeUndefined();
    expect(await meetingRecording.list.invoke()).toHaveLength(1);
  });
});

describe('installStandaloneMockBridge', () => {
  it('makes the bridge resolvable through the meetingRecording ipc accessor', async () => {
    expect(installStandaloneMockBridge()).toBe(true);

    // `@aionui/microapp-shared` 的 resolver 会把解析到的 bridge 缓存在模块级
    // Map 里,所以这里重置模块注册表,保证拿到的是"装好假 bridge 之后"的新实例。
    vi.resetModules();
    const { ipcBridge } = await import('../ipc');

    const list = await ipcBridge.meetingRecording.list.invoke();
    expect(list).toHaveLength(1);
  });

  it('does not overwrite a bridge the host already installed', () => {
    const hostBridge = { list: { invoke: vi.fn() } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).ipcBridge = { meetingRecording: hostBridge };

    expect(installStandaloneMockBridge()).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.meetingRecording).toBe(hostBridge);
  });

  it('is idempotent — installing twice keeps the first bridge', () => {
    installStandaloneMockBridge();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const first = (window as any).ipcBridge.meetingRecording;

    installStandaloneMockBridge();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.meetingRecording).toBe(first);
  });
});
