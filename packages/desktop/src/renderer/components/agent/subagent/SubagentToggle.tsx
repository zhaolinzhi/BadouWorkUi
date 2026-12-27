/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import React, { useCallback, useEffect, useState } from 'react';
import SubagentToggleButton from './SubagentToggleButton';

type SubagentToggleProps = {
  /** The conversation whose agent should get the subagent tools. */
  conversation_id: string;
  /** Hide the control (team conversations manage members instead). */
  hidden?: boolean;
};

/**
 * Lets the user give this conversation's agent the `subagent_*` tools.
 *
 * The switch is per conversation: enabling starts a per-conversation MCP
 * server and persists the bridge config, so the tools appear from the next
 * agent session on. The button reflects the persisted state — it is derived
 * from the conversation's `subagent_enabled` extra, not from local state.
 */
export const SubagentToggle: React.FC<SubagentToggleProps> = ({ conversation_id, hidden }) => {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  // The bridge is absent on an older backend (or a partially mocked IPC
  // surface) — the toggle then simply does nothing.
  const bridge = ipcBridge.subagent;

  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await bridge.list.invoke({ id: conversation_id });
        if (cancelled) return;
        setEnabled(Boolean(list?.enabled));
        if (!list?.enabled) return;
        // The backend keeps the per-parent MCP server in memory only, while
        // the agent CLI's bridge dials the persisted port/token. After a
        // backend restart that persisted config is stale and every tool call
        // would fail — so ask the backend to repair it before the first turn.
        await bridge.ensure.invoke({ id: conversation_id });
      } catch {
        // Not enabled (or backend unreachable) — keep the switch off.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversation_id, bridge]);

  const toggle = useCallback(async () => {
    if (busy || !bridge) return;
    setBusy(true);
    const next = !enabled;
    try {
      if (next) {
        await bridge.enable.invoke({ id: conversation_id });
      } else {
        await bridge.disable.invoke({ id: conversation_id });
      }
      setEnabled(next);
    } catch {
      // Keep the previous state — the toggle must not lie about the backend.
    } finally {
      setBusy(false);
    }
  }, [bridge, busy, conversation_id, enabled]);

  if (hidden) return null;

  return <SubagentToggleButton enabled={enabled} busy={busy} onToggle={toggle} />;
};

export default SubagentToggle;
