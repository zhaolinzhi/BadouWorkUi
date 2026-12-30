/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const enableMock = vi.fn();
const disableMock = vi.fn();
const listMock = vi.fn();
const ensureMock = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    subagent: {
      enable: { invoke: (...args: unknown[]) => enableMock(...args) },
      disable: { invoke: (...args: unknown[]) => disableMock(...args) },
      list: { invoke: (...args: unknown[]) => listMock(...args) },
      ensure: { invoke: (...args: unknown[]) => ensureMock(...args) },
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { SubagentToggle } from '@/renderer/components/agent/subagent/SubagentToggle';

describe('SubagentToggle', () => {
  beforeEach(() => {
    enableMock.mockReset();
    disableMock.mockReset();
    listMock.mockReset();
    ensureMock.mockReset();
    ensureMock.mockResolvedValue({ parent_conversation_id: 'conv-1', enabled: true });
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: false,
      subagents: [],
    });
  });

  it('shows the off state when the conversation has no subagent capability', async () => {
    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });
    expect(button.textContent).toContain('agent.subagent.statusOff');
  });

  it('shows the on state when the backend reports the capability enabled', async () => {
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: true,
      subagents: [],
    });

    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });
    expect(button.textContent).toContain('agent.subagent.statusOn');
  });

  it('enables the capability when clicked from the off state', async () => {
    enableMock.mockResolvedValue({ parent_conversation_id: 'conv-1', enabled: true });

    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(enableMock).toHaveBeenCalledWith({ id: 'conv-1' });
    });
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('disables the capability when clicked from the on state', async () => {
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: true,
      subagents: [],
    });
    disableMock.mockResolvedValue({ parent_conversation_id: 'conv-1', enabled: false });

    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(disableMock).toHaveBeenCalledWith({ id: 'conv-1' });
    });
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('keeps the previous state when the backend call fails', async () => {
    enableMock.mockRejectedValue(new Error('boom'));

    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(enableMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });
  });

  it('repairs a stale backend bridge config when the conversation is enabled', async () => {
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: true,
      subagents: [],
    });

    render(<SubagentToggle conversation_id='conv-1' />);

    await waitFor(() => {
      expect(ensureMock).toHaveBeenCalledWith({ id: 'conv-1' });
    });
  });

  it('does not touch the backend when the conversation is not enabled', async () => {
    render(<SubagentToggle conversation_id='conv-1' />);

    const button = await screen.findByTestId('subagent-toggle');
    await waitFor(() => {
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });
    expect(ensureMock).not.toHaveBeenCalled();
  });
});
