import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import React from 'react';

const claimPending = vi.fn();
let emitterCallback: ((payload: { path: string }) => void) | null = null;

vi.mock('@/common', () => ({
  ipcBridge: {
    fileOpen: {
      received: {
        on: (callback: (payload: { path: string }) => void) => {
          emitterCallback = callback;
          return () => {
            emitterCallback = null;
          };
        },
      },
      claimPending: { invoke: () => claimPending() },
    },
    conversation: {
      get: { invoke: async () => ({ id: 'conv-1', extra: { workspace: '/w/docs' } }) },
    },
  },
}));

vi.mock('@renderer/hooks/file/fileOpen/openFileInConversation', () => ({
  openFileInConversation: vi.fn(async () => ({ kind: 'created', conversationId: 'conv-9' })),
}));

// 预览器依赖 PreviewProvider；这个测试只关心"文件来了会不会被处理"。
vi.mock('@renderer/hooks/file/usePreviewLauncher', () => ({
  usePreviewLauncher: () => ({ launchPreview: vi.fn(async () => undefined), loading: false, errorKind: null }),
}));

vi.mock('@renderer/pages/conversation/explorer/currentConversationStore', () => ({
  useCurrentConversation: () => null,
}));

const navigateMock = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

import { openFileInConversation } from '@renderer/hooks/file/fileOpen/openFileInConversation';
import { useFileOpenHandler } from '@renderer/hooks/file/fileOpen/useFileOpenHandler';

const Harness: React.FC = () => {
  useFileOpenHandler();
  return <div data-testid='harness' />;
};

describe('useFileOpenHandler', () => {
  beforeEach(() => {
    claimPending.mockReset();
    claimPending.mockResolvedValue([]);
    vi.mocked(openFileInConversation).mockClear();
  });

  it('claims the pending requests on mount', async () => {
    render(<Harness />);
    await waitFor(() => expect(claimPending).toHaveBeenCalled());
  });

  it('opens a document that arrives through the emitter', async () => {
    render(<Harness />);
    await waitFor(() => expect(emitterCallback).not.toBeNull());
    emitterCallback?.({ path: '/w/docs/a.md' });
    await waitFor(() => expect(openFileInConversation).toHaveBeenCalledWith('/w/docs/a.md', expect.anything()));
  });

  it('ignores a path it has already handled', async () => {
    render(<Harness />);
    await waitFor(() => expect(emitterCallback).not.toBeNull());
    emitterCallback?.({ path: '/w/docs/a.md' });
    emitterCallback?.({ path: '/w/docs/a.md' });
    await waitFor(() => expect(openFileInConversation).toHaveBeenCalledTimes(1));
  });
});
