/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendDepsSpy } = vi.hoisted(() => ({
  sendDepsSpy: vi.fn(),
}));

vi.mock('@/common', async () => {
  const actual = await vi.importActual<typeof import('@/common')>('@/common');
  return {
    ...actual,
    ipcBridge: {
      ...actual.ipcBridge,
      subagent: {
        list: { invoke: vi.fn().mockResolvedValue({ enabled: false, subagents: [] }) },
        enable: { invoke: vi.fn().mockResolvedValue({ enabled: true }) },
        disable: { invoke: vi.fn().mockResolvedValue({ enabled: false }) },
        ensure: { invoke: vi.fn().mockResolvedValue({ enabled: false }) },
        statusChanged: { on: () => () => {} },
        spawned: { on: () => () => {} },
      },
    },
  };
});

vi.mock('@icon-park/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@icon-park/react')>();
  return { ...actual };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
  i18n: { language: 'zh-CN' },
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidAssistantSelection', () => ({
  useGuidAssistantSelection: () => ({
    selectedAssistantId: 'assistant-1',
    setSelectedAssistantId: vi.fn(),
    defaultAssistantId: 'assistant-1',
    selectedAssistant: undefined,
    selectedAssistantBackend: 'aionrs',
    selectedAssistantAvailable: true,
    assistants: [],
    selectedMode: 'default',
    setSelectedMode: vi.fn(),
    selectedAcpModel: null,
    setSelectedAcpModel: vi.fn(),
    currentAcpCachedModelInfo: null,
    currentAgentAvailableCommands: [],
    currentAgentModeOptions: [],
    currentThoughtLevelOption: null,
    isGoogleAuth: false,
    setIsGoogleAuth: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidInput', () => ({
  useGuidInput: () => ({
    input: '',
    setInput: vi.fn(),
    files: [],
    setFiles: vi.fn(),
    dir: '/tmp',
    setDir: vi.fn(),
    loading: false,
    setLoading: vi.fn(),
    handleFilesPicked: vi.fn(),
    handleFilesUploaded: vi.fn(),
    handleSpeechTranscript: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidSend', () => ({
  useGuidSend: (deps: unknown) => {
    sendDepsSpy(deps);
    return { sendMessageHandler: vi.fn(), isButtonDisabled: false };
  },
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidModelSelection', () => ({
  useGuidModelSelection: () => ({
    modelList: [],
    current_model: null,
    setCurrentModel: vi.fn(),
    resetCurrentModel: vi.fn(),
    isGoogleAuth: false,
  }),
}));

vi.mock('@/renderer/pages/guid/hooks/useTypewriterPlaceholder', () => ({
  useTypewriterPlaceholder: () => '',
}));

vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ user: { username: 'tester', token: 'tok' }, status: 'authenticated' }),
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));

// A minimal theme avoids the IPC-backed ThemeProvider in tests.
vi.mock('@/renderer/hooks/context/ThemeContext', () => ({
  useThemeContext: () => ({ theme: 'light', fontScale: 1 }),
}));

vi.mock('@/renderer/components/chat/SpeechInputButton', () => ({ default: () => null }));
// The action row lives inside the input card — render it so the switch is
// really in the DOM.
vi.mock('@/renderer/pages/guid/components/GuidInputCard', () => ({
  default: ({ actionRow }: { actionRow?: React.ReactNode }) => <div data-testid='guid-input-card'>{actionRow}</div>,
}));
vi.mock('@/renderer/pages/guid/components/AssistantSelectionArea', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/GuidModelSelector', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/QuickActionButtons', () => ({ default: () => null }));
vi.mock('@/renderer/pages/settings/SettingsModal/contents/FeedbackReportModal', () => ({ default: () => null }));

// The action row renders the subagent switch — keep the real one so the test
// asserts what the user actually clicks.
vi.mock('@/renderer/pages/guid/components/GuidActionRow', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/guid/components/GuidActionRow')>();
  return {
    ...actual,
    default: (props: Record<string, unknown>) => {
      const Row = actual.default as (p: Record<string, unknown>) => React.ReactElement;
      return <Row {...props} />;
    },
  };
});

import GuidPage from '@/renderer/pages/guid/GuidPage';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/guid' }]}>
      <Routes>
        <Route path='/guid' element={<GuidPage />} />
      </Routes>
    </MemoryRouter>
  );

type GuidSendDeps = { subagentEnabled: boolean };

const lastSendDeps = (): GuidSendDeps | undefined => {
  const call = sendDepsSpy.mock.calls.at(-1);
  return call ? (call[0] as GuidSendDeps) : undefined;
};

describe('GuidPage subagent switch', () => {
  beforeEach(() => {
    sendDepsSpy.mockReset();
  });

  it('renders the subagent switch in the action row, on by default', async () => {
    renderPage();
    const toggle = await screen.findByTestId('subagent-toggle');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('starts the new conversation with the subagent capability on', async () => {
    renderPage();
    await screen.findByTestId('subagent-toggle');
    expect(lastSendDeps()?.subagentEnabled).toBe(true);
  });

  it('passes the switch state into the send flow', async () => {
    renderPage();
    const toggle = await screen.findByTestId('subagent-toggle');

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(lastSendDeps()?.subagentEnabled).toBe(false);
    });
  });
});
