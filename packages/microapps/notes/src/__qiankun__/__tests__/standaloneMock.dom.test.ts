/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * standalone 内存假 bridge 的单测
 *
 * 覆盖两件事:
 *   1. 假 bridge 的行为跟宿主那侧对齐(增删改查 / 过滤 / 收藏 / 报错);
 *   2. 装上之后,`__qiankun__/ipc.ts` 的 resolver 能真的拿到它 ——
 *      这是「standalone dev 不再整页崩掉」的关键一环。
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { __clearIpcResolverCacheForTests } from '@aionui/microapp-shared';
import { getAvailableModels } from '@common/utils/modelCapabilities';
import { buildAiModelGroups } from '@aionui/ui';
import { createStandaloneMockBridge, installStandaloneMockBridge } from '../standaloneMock';
import { ipcBridge } from '../ipc';

beforeEach(() => {
  __clearIpcResolverCacheForTests();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).ipcBridge;
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (window as any).ipcBridge;
});

describe('createStandaloneMockBridge — notebooks', () => {
  it('lists the seeded notebooks', async () => {
    const { notebooks } = createStandaloneMockBridge();
    const list = await notebooks.list.invoke();
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((nb) => typeof nb.id === 'string' && typeof nb.name === 'string')).toBe(true);
  });

  it('creates a notebook that shows up in the next list', async () => {
    const { notebooks } = createStandaloneMockBridge();
    const created = await notebooks.create.invoke({ name: 'Fresh' });
    expect(created.name).toBe('Fresh');
    const list = await notebooks.list.invoke();
    expect(list.map((nb) => nb.id)).toContain(created.id);
  });

  it('renames a notebook without touching its notes', async () => {
    const { notebooks, notes } = createStandaloneMockBridge();
    const [notebook] = await notebooks.list.invoke();
    const before = await notes.list.invoke({});

    const updated = await notebooks.update.invoke({ id: notebook.id, name: 'Renamed' });

    expect(updated.name).toBe('Renamed');
    expect((await notes.list.invoke({})).length).toBe(before.length);
  });

  it('rejects renaming a notebook that does not exist', async () => {
    const { notebooks } = createStandaloneMockBridge();
    await expect(notebooks.update.invoke({ id: 'nope', name: 'x' })).rejects.toThrow(/not found/);
  });

  it('deletes a notebook together with the notes inside it', async () => {
    const { notebooks, notes } = createStandaloneMockBridge();
    const [notebook] = await notebooks.list.invoke();
    const notesBefore = await notes.list.invoke({ notebook_id: notebook.id });
    expect(notesBefore.length).toBeGreaterThan(0);

    await notebooks.delete.invoke({ id: notebook.id });

    expect((await notebooks.list.invoke()).map((nb) => nb.id)).not.toContain(notebook.id);
    expect(await notes.list.invoke({ notebook_id: notebook.id })).toHaveLength(0);
  });

  it('lists only the notes that belong to the given notebook', async () => {
    const { notebooks, notes } = createStandaloneMockBridge();
    const [notebook, other] = await notebooks.list.invoke();

    const owned = await notebooks.listNotes.invoke({ id: notebook.id });

    expect(owned.length).toBeGreaterThan(0);
    expect(owned.every((note) => note.notebookId === notebook.id)).toBe(true);
    expect((await notes.list.invoke({ notebook_id: other.id })).length).toBeGreaterThan(0);
  });
});

describe('createStandaloneMockBridge — notes', () => {
  it('creates a note under the given notebook', async () => {
    const { notebooks, notes } = createStandaloneMockBridge();
    const [notebook] = await notebooks.list.invoke();

    const created = await notes.create.invoke({ title: 'Fresh note', notebook_id: notebook.id });

    expect(created.notebookId).toBe(notebook.id);
    expect((await notes.list.invoke({ notebook_id: notebook.id })).map((n) => n.id)).toContain(created.id);
  });

  it('updates title and content of an existing note', async () => {
    const { notes } = createStandaloneMockBridge();
    const [note] = await notes.list.invoke({});

    const updated = await notes.update.invoke({ id: note.id, title: 'New title', content: 'New body' });

    expect(updated.title).toBe('New title');
    expect(updated.content).toBe('New body');
  });

  it('toggles the star flag and reports the new value', async () => {
    const { notes } = createStandaloneMockBridge();
    const [note] = await notes.list.invoke({});
    const before = note.star;

    const starred = await notes.star.invoke({ id: note.id });

    expect(starred).toBe(!before);
  });

  it('filters the list by starred flag', async () => {
    const { notes } = createStandaloneMockBridge();
    await notes.star.invoke({ id: (await notes.list.invoke({}))[0].id });

    const starred = await notes.list.invoke({ starred: true });

    expect(starred.length).toBeGreaterThan(0);
    expect(starred.every((note) => note.star)).toBe(true);
  });

  it('returns an empty body for an unknown note instead of throwing', async () => {
    const { notes } = createStandaloneMockBridge();
    await expect(notes.raw.invoke({ id: 'nope' })).resolves.toBe('');
  });

  it('rejects reading a note that does not exist', async () => {
    const { notes } = createStandaloneMockBridge();
    await expect(notes.get.invoke({ id: 'nope' })).rejects.toThrow(/not found/);
  });

  it('leaves the list untouched when deleting an unknown note', async () => {
    const { notes } = createStandaloneMockBridge();
    const before = await notes.list.invoke({});

    await notes.delete.invoke({ id: 'nope' });

    expect((await notes.list.invoke({})).length).toBe(before.length);
  });
});

describe('createStandaloneMockBridge — 假会话桥', () => {
  it('假会话桥 —— 发问能收到一段带 [Mock] 标识的假回复', async () => {
    const bridge = createStandaloneMockBridge();
    const events: Array<{ type: string; data?: unknown }> = [];
    // 订阅假桥的流 —— 假回复就是通过这个订阅推过来的。
    bridge.conversation.responseStream.on((event) => {
      events.push(event as { type: string; data?: unknown });
    });

    const created = await bridge.conversation.create.invoke({ name: '测试会话', extra: {} });
    expect(created.id).toBeTruthy();

    const sent = await bridge.conversation.sendMessage.invoke({
      conversation_id: created.id,
      input: '帮我润色',
    });
    expect(sent.msg_id).toBeTruthy();
    expect(sent.turn_id).toBeTruthy();

    // 假回复是异步推的 —— 等它到齐。
    await vi.waitFor(() => {
      expect(events.some((event) => event.type === 'finish')).toBe(true);
    });

    const content = events
      .filter((event) => event.type === 'content')
      .map((event) => (event.data as { content?: string })?.content ?? '')
      .join('');
    // 假数据必须打标 —— 否则会被当成真实回复。
    expect(content).toContain('[Mock]');
    expect(content).toContain('帮我润色');
  });

  it('假助手与假 provider 都带 [Mock] 标识', async () => {
    const bridge = createStandaloneMockBridge();

    const assistants = await bridge.assistants.list.invoke();
    expect(assistants[0].name).toContain('[Mock]');
    expect(assistants[0].agent?.type).toBe('aionrs');

    const providers = await bridge.mode.listProviders.invoke();
    expect(providers[0].name).toContain('[Mock]');
  });
});

describe('installStandaloneMockBridge', () => {
  it('makes the bridge resolvable through the notes ipc accessor', async () => {
    expect(installStandaloneMockBridge()).toBe(true);

    const list = await ipcBridge.notebooks.list.invoke();
    expect(list.length).toBeGreaterThan(0);
    expect(await ipcBridge.notes.list.invoke({})).toBeDefined();
  });

  it('does not overwrite a bridge the host already installed', () => {
    const hostBridge = { list: { invoke: vi.fn() } };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).ipcBridge = { notebooks: hostBridge };

    expect(installStandaloneMockBridge()).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.notebooks).toBe(hostBridge);
  });

  it('is idempotent — installing twice keeps the first bridge', async () => {
    installStandaloneMockBridge();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const first = (window as any).ipcBridge.notebooks;

    installStandaloneMockBridge();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).ipcBridge.notebooks).toBe(first);
  });
});

describe('standalone 假会话桥 —— AI 帮写', () => {
  it('假回复不复述隐藏的选区提示（那段是给模型看的）', async () => {
    const { conversation } = createStandaloneMockBridge();
    const chunks: string[] = [];
    conversation.responseStream.on((event) => {
      if (event.type === 'content') {
        chunks.push((event.data as { content: string }).content);
      }
    });

    await conversation.sendMessage.invoke({
      conversation_id: 'conv-1',
      input:
        '润色一下\n\n以下是用户在笔记中选中的内容（本次任务的处理对象）：\n<note_selection>\n被选中的原文\n</note_selection>\n请基于这段选中的内容完成任务。',
    });

    // 假回复是分几段推的（每段 60ms）—— 等它推完。
    await new Promise((resolve) => setTimeout(resolve, 400));
    const text = chunks.join('');
    expect(text).toContain('润色一下');
    expect(text).not.toContain('<note_selection>');
    expect(text).not.toContain('被选中的原文');
  });

  it('模型下拉拿得到分组与模型 —— provider → 模型 id 的契约锁死', async () => {
    const { mode } = createStandaloneMockBridge();
    const providers = await mode.listProviders.invoke();

    expect(providers.length).toBeGreaterThan(0);
    const groups = buildAiModelGroups(providers, getAvailableModels);

    // 分组键 = provider id，标题 = provider 名。
    expect(groups.map((group) => group.key)).toEqual(providers.map((provider) => provider.id));
    expect(groups[0].title).toBe(providers[0].name);

    // 模型项：id = `providerId::modelName`，模型名就是 provider.models 里那个。
    const expectedModels = getAvailableModels(providers[0]);
    expect(expectedModels.length).toBeGreaterThan(0);
    expect(groups[0].models.map((model) => model.id)).toEqual(
      expectedModels.map((modelName) => `${providers[0].id}::${modelName}`)
    );
    expect(groups[0].models.map((model) => model.modelName)).toEqual(expectedModels);
    expect(groups[0].models.every((model) => model.providerId === providers[0].id)).toBe(true);
  });
});
