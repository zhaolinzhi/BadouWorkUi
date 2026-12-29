import { beforeEach, describe, expect, it, vi } from 'vitest';

const createConversation = vi.fn();
const listAssistants = vi.fn();
const getAssistant = vi.fn();
const listProviders = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    assistants: {
      list: { invoke: () => listAssistants() },
      get: { invoke: (params: unknown) => getAssistant(params) },
    },
    conversation: {
      create: { invoke: (params: unknown) => createConversation(params) },
    },
  },
}));

vi.mock('@renderer/hooks/agent/useModelProviderList', () => ({
  fetchProviders: () => listProviders(),
}));

import { createConversationForFile } from '@renderer/hooks/file/fileOpen/createConversationForFile';

const AIONRS_ASSISTANT = {
  id: 'a1',
  enabled: true,
  source: 'builtin',
  agent: { type: 'aionrs', source: 'internal' },
};

describe('createConversationForFile', () => {
  // 用例之间互不干扰 —— `createConversation` 的调用记录会被上一条用例留下，
  // 后面的 `not.toHaveBeenCalled()` 断言就会误判。
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a conversation whose workspace is the file directory', async () => {
    listAssistants.mockResolvedValue([AIONRS_ASSISTANT]);
    getAssistant.mockResolvedValue({
      id: 'a1',
      defaults: {
        model: { mode: 'fixed', value: 'gpt-4o' },
        permission: { mode: 'auto' },
        thought_level: { mode: 'auto' },
        skills: { mode: 'auto' },
        mcps: { mode: 'auto' },
      },
      preferences: {},
      capabilities: { default_skill_ids: [], custom_skill_names: [], default_disabled_builtin_skill_ids: [] },
    });
    listProviders.mockResolvedValue([{ id: 'p1', platform: 'openai', models: ['gpt-4o'] }]);
    createConversation.mockResolvedValue({ id: 'conv-9' });

    const result = await createConversationForFile('/w/docs/a.md', 'en-US');

    expect(result).toEqual({ conversationId: 'conv-9', agentType: 'aionrs' });
    const body = createConversation.mock.calls[0][0] as Record<string, unknown>;
    expect(body.name).toBe('a.md');
    expect(body.extra).toMatchObject({
      workspace: '/w/docs',
      custom_workspace: true,
      default_files: ['a.md'],
    });
  });

  it('splits a windows path on the backslash separator', async () => {
    listAssistants.mockResolvedValue([AIONRS_ASSISTANT]);
    getAssistant.mockResolvedValue({
      id: 'a1',
      defaults: {
        model: { mode: 'fixed', value: 'gpt-4o' },
        permission: { mode: 'auto' },
        thought_level: { mode: 'auto' },
        skills: { mode: 'auto' },
        mcps: { mode: 'auto' },
      },
      preferences: {},
      capabilities: { default_skill_ids: [], custom_skill_names: [], default_disabled_builtin_skill_ids: [] },
    });
    listProviders.mockResolvedValue([{ id: 'p1', platform: 'openai', models: ['gpt-4o'] }]);
    createConversation.mockResolvedValue({ id: 'conv-10' });

    await createConversationForFile('C:\\w\\docs\\a.md', 'en-US');

    const body = createConversation.mock.calls[0][0] as Record<string, unknown>;
    expect(body.name).toBe('a.md');
    expect(body.extra).toMatchObject({
      workspace: 'C:\\w\\docs',
      custom_workspace: true,
      default_files: ['a.md'],
    });
  });

  it('throws when there is no assistant at all', async () => {
    listAssistants.mockResolvedValue([]);
    await expect(createConversationForFile('/w/docs/a.md', 'en-US')).rejects.toThrow(/assistant/i);
    expect(createConversation).not.toHaveBeenCalled();
  });

  it('throws when an aionrs assistant has no usable model', async () => {
    listAssistants.mockResolvedValue([AIONRS_ASSISTANT]);
    getAssistant.mockResolvedValue({
      id: 'a1',
      defaults: {
        model: { mode: 'auto' },
        permission: { mode: 'auto' },
        thought_level: { mode: 'auto' },
        skills: { mode: 'auto' },
        mcps: { mode: 'auto' },
      },
      preferences: {},
      capabilities: { default_skill_ids: [], custom_skill_names: [], default_disabled_builtin_skill_ids: [] },
    });
    listProviders.mockResolvedValue([]);
    await expect(createConversationForFile('/w/docs/a.md', 'en-US')).rejects.toThrow(/model/i);
    expect(createConversation).not.toHaveBeenCalled();
  });
});
