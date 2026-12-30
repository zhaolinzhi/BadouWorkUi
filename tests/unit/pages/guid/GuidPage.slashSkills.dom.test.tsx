/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 新建对话（guid）页的 `/` 菜单必须能唤起用户自己导入的技能。
 *
 * 该页的技能列表来自全局索引，用户导入后（`source: 'custom'`）默认没有勾选，
 * 所以新会话不会挂载它 —— 它属于「本轮即时注入」那一组，仍要出现在菜单里，
 * 并在发送首条消息时随 `inject_skills` 一起带出。
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React, { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendDepsSpy, setDirSpy } = vi.hoisted(() => ({
  sendDepsSpy: vi.fn(),
  setDirSpy: vi.fn(),
}));

vi.mock('@/renderer/hooks/context/ConversationContext', () => ({
  useConversationContextSafe: () => ({ conversation_id: null, loadedSkills: [] }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
  i18n: { language: 'zh-CN' },
}));

// The `/` menu is driven by the skills index (IPC) and the assistant defaults.
const { listAvailableSkillsMock, assistantsGetMock } = vi.hoisted(() => ({
  listAvailableSkillsMock: vi.fn(),
  assistantsGetMock: vi.fn(),
}));
listAvailableSkillsMock.mockResolvedValue([
  {
    name: 'browser-skill',
    description: 'Automate Chromium',
    location: '/tmp/browser-skill',
    is_auto_inject: false,
    is_custom: true,
    source: 'custom',
  },
  {
    name: 'cron',
    description: 'Scheduled tasks',
    location: '/tmp/cron',
    is_auto_inject: true,
    is_custom: false,
    source: 'builtin',
  },
]);

// An assistant with no defaults of its own: only builtin auto-inject skills are
// mounted on the new conversation, so a user-imported one stays injectable.
assistantsGetMock.mockResolvedValue({
  id: 'assistant-1',
  name: 'Tester',
  defaults: {
    model: { mode: 'auto' },
    permission: { mode: 'auto' },
    thought_level: { mode: 'auto' },
    skills: { mode: 'none' },
    mcps: { mode: 'auto' },
  },
  prompts: { recommended: [], recommended_i18n: {} },
  preferences: {},
});

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: {
      listAvailableSkills: { invoke: (...args: unknown[]) => listAvailableSkillsMock(...args) },
      exists: { invoke: vi.fn().mockResolvedValue(true) },
    },
    subagent: { enable: { invoke: vi.fn().mockResolvedValue({ enabled: true }) } },
    conversation: { create: { invoke: vi.fn() } },
    assistants: { get: { invoke: (...args: unknown[]) => assistantsGetMock(...args) } },
  },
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
    // The agent advertises its own commands. They cover a different namespace
    // than skills, so they must not hide the skills.
    currentAgentAvailableCommands: [{ name: 'compact', description: 'Compact the context', kind: 'template' }],
    currentAgentModeOptions: [],
    currentThoughtLevelOption: null,
    isGoogleAuth: false,
    setIsGoogleAuth: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidInput', () => ({
  useGuidInput: () => {
    // Real state: the page owns the draft and the setters must be stable —
    // GuidPage's prefill effect lists them as deps. The draft starts empty
    // like the real hook; the test types the `/` that opens the menu.
    const [input, setInput] = useState('');
    const [files, setFiles] = useState<unknown[]>([]);
    return {
      input,
      setInput,
      files,
      setFiles,
      dir: '',
      setDir: setDirSpy,
      loading: false,
      setLoading: vi.fn(),
      handleFilesPicked: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleSpeechTranscript: vi.fn(),
      handleTextareaFocus: vi.fn(),
      handleTextareaBlur: vi.fn(),
      forgetPastedOriginalText: vi.fn(),
      getPastedTextInlineAction: vi.fn(),
      handleRemoveFile: vi.fn(),
      onPaste: vi.fn(),
      isFileDragging: false,
      dragHandlers: {},
    };
  },
}));

vi.mock('@/renderer/pages/guid/hooks/useGuidSend', () => ({
  useGuidSend: (deps: unknown) => {
    sendDepsSpy(deps);
    return { sendMessageHandler: vi.fn(), isButtonDisabled: false, handleSend: vi.fn() };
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

vi.mock('@/renderer/hooks/context/ThemeContext', () => ({
  useThemeContext: () => ({ theme: 'light', fontScale: 1 }),
}));

vi.mock('@/renderer/components/chat/SpeechInputButton', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/AssistantSelectionArea', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/GuidModelSelector', () => ({ default: () => null }));
vi.mock('@/renderer/pages/guid/components/QuickActionButtons', () => ({ default: () => null }));
vi.mock('@/renderer/pages/settings/SettingsModal/contents/FeedbackReportModal', () => ({ default: () => null }));

// The slash menu is passed into the input card — render it so the assertion
// reads the same DOM the user sees. The textarea is driven through the card's
// real `onInputChange`, so typing `/` reaches the page like a keystroke does.
vi.mock('@/renderer/pages/guid/components/GuidInputCard', () => ({
  default: ({
    input,
    onInputChange,
    slashCommandMenu,
  }: {
    input: string;
    onInputChange: (value: string) => void;
    slashCommandMenu?: React.ReactNode;
  }) => (
    <div data-testid='guid-input-card'>
      <textarea value={input} onChange={(event) => onInputChange(event.target.value)} />
      {slashCommandMenu}
    </div>
  ),
}));
vi.mock('@/renderer/pages/guid/components/GuidActionRow', () => ({ default: () => null }));

import GuidPage from '@/renderer/pages/guid/GuidPage';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/guid' }]}>
      <Routes>
        <Route path='/guid' element={<GuidPage />} />
      </Routes>
    </MemoryRouter>
  );

type GuidSendDeps = { injectableSkillNames?: readonly string[] };

const lastSendDeps = (): GuidSendDeps | undefined => {
  const call = sendDepsSpy.mock.calls.at(-1);
  return call ? (call[0] as GuidSendDeps) : undefined;
};

describe('GuidPage slash menu skills', () => {
  beforeEach(() => {
    sendDepsSpy.mockReset();
  });

  it('lists the skills the new conversation will carry and the ones it will not', async () => {
    renderPage();

    // The user types the `/` that opens the menu.
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '/' } });

    // `cron` is builtin + auto-inject → mounted on the new conversation.
    // `browser-skill` was imported by the user → not mounted, injectable.
    await waitFor(() => {
      expect(screen.getByText('/cron')).toBeTruthy();
      expect(screen.getByText('/browser-skill')).toBeTruthy();
    });
    expect(screen.getByText('/compact')).toBeTruthy();
  });

  it('hands the injectable skills to the send flow', async () => {
    renderPage();
    await screen.findByTestId('guid-input-card');

    await waitFor(() => {
      expect(lastSendDeps()?.injectableSkillNames).toContain('browser-skill');
    });
  });
});
