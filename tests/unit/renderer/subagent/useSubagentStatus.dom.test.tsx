/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listMock, statusChangedHandlers, reconnectedHandlers } = vi.hoisted(() => ({
  listMock: vi.fn(),
  statusChangedHandlers: new Set<(event: unknown) => void>(),
  reconnectedHandlers: new Set<() => void>(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    subagent: {
      list: { invoke: (...args: unknown[]) => listMock(...args) },
      statusChanged: {
        on: (callback: (event: unknown) => void) => {
          statusChangedHandlers.add(callback);
          return () => statusChangedHandlers.delete(callback);
        },
      },
    },
    realtime: {
      reconnected: {
        on: (callback: () => void) => {
          reconnectedHandlers.add(callback);
          return () => reconnectedHandlers.delete(callback);
        },
      },
    },
  },
}));

// The message list is a conversation-scoped context; the hook only needs it
// for ACP plan entries, which the roster path does not use.
vi.mock('@/renderer/pages/conversation/Messages/hooks', () => ({
  useMessageList: () => [],
}));

import { useSubagentStatus } from '@/renderer/components/agent/subagent/useSubagentStatus';

const rosterItem = (overrides: Record<string, unknown> = {}) => ({
  subagent_id: 's1',
  parent_conversation_id: 'conv-1',
  conversation_id: 'child-1',
  name: 'probe-writer',
  task: '写入 /tmp/demo.txt',
  status: 'running',
  created_at: 1,
  updated_at: 2,
  ...overrides,
});

describe('useSubagentStatus — conversation-level subagent roster', () => {
  beforeEach(() => {
    listMock.mockReset();
    statusChangedHandlers.clear();
    reconnectedHandlers.clear();
    listMock.mockResolvedValue({ parent_conversation_id: 'conv-1', enabled: true, subagents: [] });
  });

  it('turns the roster into task-list entries so the progress pill has data', async () => {
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: true,
      subagents: [rosterItem()],
    });

    const { result } = renderHook(() => useSubagentStatus({ conversation_id: 'conv-1' }));

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });
    // The task text is the title — the user wants to SEE what the subagent does.
    expect(result.current.tasks[0].title).toBe('写入 /tmp/demo.txt');
    expect(result.current.runningCount).toBe(1);
    expect(result.current.totalCount).toBe(1);
    // A running subagent is also an active agent.
    expect(result.current.activeCount).toBe(1);
  });

  it('keeps terminal subagents in the task list so the history stays visible', async () => {
    listMock.mockResolvedValue({
      parent_conversation_id: 'conv-1',
      enabled: true,
      subagents: [rosterItem({ status: 'completed' })],
    });

    const { result } = renderHook(() => useSubagentStatus({ conversation_id: 'conv-1' }));

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });
    expect(result.current.tasks[0].status).toBe('completed');
    expect(result.current.runningCount).toBe(0);
    // A finished subagent is not an active agent any more.
    expect(result.current.activeCount).toBe(0);
  });

  it('applies a status change pushed over the websocket', async () => {
    const { result } = renderHook(() => useSubagentStatus({ conversation_id: 'conv-1' }));

    await waitFor(() => {
      expect(statusChangedHandlers.size).toBe(1);
    });

    act(() => {
      for (const handler of statusChangedHandlers) {
        handler({
          user_id: 'user-1',
          parent_conversation_id: 'conv-1',
          subagent_id: 's2',
          conversation_id: 'child-2',
          name: 'live-worker',
          status: 'running',
        });
      }
    });

    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });
    expect(result.current.tasks[0].title).toBe('live-worker');
    expect(result.current.runningCount).toBe(1);
  });

  it('ignores status changes belonging to another conversation', async () => {
    const { result } = renderHook(() => useSubagentStatus({ conversation_id: 'conv-1' }));

    await waitFor(() => {
      expect(statusChangedHandlers.size).toBe(1);
    });

    act(() => {
      for (const handler of statusChangedHandlers) {
        handler({
          user_id: 'user-1',
          parent_conversation_id: 'conv-2',
          subagent_id: 's9',
          conversation_id: 'child-9',
          name: 'other',
          status: 'running',
        });
      }
    });

    expect(result.current.tasks).toHaveLength(0);
  });
});
