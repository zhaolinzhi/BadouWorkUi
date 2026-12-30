import { describe, expect, it, vi } from 'vitest';
import { openFileInConversation, type FileOpenDeps } from '@renderer/hooks/file/fileOpen/openFileInConversation';

const createDeps = (overrides: Partial<FileOpenDeps> = {}): FileOpenDeps => ({
  getCurrentConversationId: () => null,
  getConversationWorkspace: async () => null,
  createConversation: vi.fn(async () => 'new-conv'),
  navigateToConversation: vi.fn(),
  openPreview: vi.fn(async () => undefined),
  attachFileToConversation: vi.fn(),
  openWithSystemApp: vi.fn(async () => undefined),
  notifyFailure: vi.fn(),
  ...overrides,
});

describe('openFileInConversation', () => {
  it('creates a conversation when there is no current one', async () => {
    const deps = createDeps();
    const result = await openFileInConversation('/w/docs/a.md', deps);
    expect(result).toEqual({ kind: 'created', conversationId: 'new-conv' });
    expect(deps.createConversation).toHaveBeenCalledWith('/w/docs/a.md');
    expect(deps.navigateToConversation).toHaveBeenCalledWith('new-conv');
  });

  it('reuses the current conversation when the file is inside its workspace', async () => {
    const deps = createDeps({
      getCurrentConversationId: () => 'conv-1',
      getConversationWorkspace: async () => '/w/docs',
    });
    const result = await openFileInConversation('/w/docs/a.md', deps);
    expect(result).toEqual({ kind: 'reused', conversationId: 'conv-1' });
    expect(deps.createConversation).not.toHaveBeenCalled();
    expect(deps.openPreview).toHaveBeenCalledWith('/w/docs/a.md');
    expect(deps.attachFileToConversation).toHaveBeenCalledWith('conv-1', '/w/docs/a.md');
  });

  it('creates a conversation when the file is outside the current workspace', async () => {
    const deps = createDeps({
      getCurrentConversationId: () => 'conv-1',
      getConversationWorkspace: async () => '/w/other',
    });
    const result = await openFileInConversation('/w/docs/a.md', deps);
    expect(result).toEqual({ kind: 'created', conversationId: 'new-conv' });
    expect(deps.attachFileToConversation).not.toHaveBeenCalledWith('conv-1', expect.anything());
  });

  it('falls back to the system app when the conversation cannot be created', async () => {
    const deps = createDeps({
      createConversation: async () => {
        throw new Error('no model configured');
      },
    });
    const result = await openFileInConversation('/w/docs/a.md', deps);
    expect(result).toEqual({ kind: 'failed' });
    expect(deps.openWithSystemApp).toHaveBeenCalledWith('/w/docs/a.md');
    expect(deps.notifyFailure).toHaveBeenCalledWith('/w/docs/a.md');
  });

  it('falls back to the system app when the preview cannot be opened', async () => {
    const deps = createDeps({
      openPreview: async () => {
        throw new Error('read failed');
      },
    });
    const result = await openFileInConversation('/w/docs/a.md', deps);
    expect(result).toEqual({ kind: 'failed' });
    expect(deps.openWithSystemApp).toHaveBeenCalledWith('/w/docs/a.md');
  });

  it('attaches the file to the conversation it just created', async () => {
    const deps = createDeps();
    await openFileInConversation('/w/docs/a.md', deps);
    expect(deps.attachFileToConversation).toHaveBeenCalledWith('new-conv', '/w/docs/a.md');
  });
});
