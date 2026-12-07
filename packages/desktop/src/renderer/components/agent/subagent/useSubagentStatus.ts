/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { TMessage } from '@/common/chat/chatLib';
import type { ITeamTaskItem } from '@/common/types/team/teamTypes';
import { useEffect, useMemo, useState } from 'react';
import { useMessageList } from '@/renderer/pages/conversation/Messages/hooks';
import { countActive, mapAcpPlanEntries, mapTeamTasks } from './subagentStatus';
import type { SubagentActiveView, SubagentStatusView, SubagentTaskView } from './types';

/** Stand-in for a missing message-list provider. */
const EMPTY_MESSAGES: TMessage[] = [];

/**
 * 把任务列表与活跃 subagent 列表合成统一的视图模型。
 * 纯函数——便于直接测试计数口径。
 */
export const buildSubagentStatusView = (
  tasks: SubagentTaskView[],
  activeAgents: SubagentActiveView[]
): SubagentStatusView => ({
  tasks,
  runningCount: tasks.filter((task) => task.status === 'in_progress').length,
  totalCount: tasks.length,
  activeCount: countActive(activeAgents),
  activeAgents,
});

type UseSubagentStatusOptions = {
  /** Team 会话 id；普通会话为 undefined。 */
  team_id?: string;
  /** 由 TeamSendBoxRuntime 带来的活跃 subagent 概览。 */
  subagents?: SubagentActiveView[];
};

/**
 * 聚合 subagent 状态。
 *
 * Team 会话：任务来自 `ipcBridge.team.listTasks`，经 `team.taskChanged`
 * 事件增量更新。
 * 普通 ACP 会话：任务来自消息流里最新的 `plan` 消息（ACP 计划模式）。
 */
export const useSubagentStatus = ({ team_id, subagents }: UseSubagentStatusOptions): SubagentStatusView => {
  // The message list is only consulted in standalone conversations, but the hook
  // itself must still be called unconditionally. A missing provider yields
  // undefined — degrade to an empty list instead of crashing the send box.
  const messages = useMessageList() ?? EMPTY_MESSAGES;
  const [teamTasks, setTeamTasks] = useState<ITeamTaskItem[]>([]);

  // Team 分支：首次拉取 + WS 增量更新 + 断线重连后重新对齐。
  useEffect(() => {
    if (!team_id) return;

    let cancelled = false;

    const load = async () => {
      try {
        const list = await ipcBridge.team.listTasks.invoke({ team_id, limit: 200 });
        if (!cancelled) setTeamTasks(list ?? []);
      } catch {
        // 任务清单是辅助信息，拉取失败不该打断对话——静默降级为「无任务」。
        if (!cancelled) setTeamTasks([]);
      }
    };

    void load();

    const unsubscribe = ipcBridge.team.taskChanged.on((event) => {
      if (event.team_id !== team_id) return;
      const changed = event.task;
      // 老事件不带 payload 时重新拉取一次。
      if (!changed) {
        void load();
        return;
      }
      setTeamTasks((prev) => {
        const index = prev.findIndex((task) => task.id === changed.id);
        if (index === -1) return [...prev, changed];
        const next = [...prev];
        next[index] = changed;
        return next;
      });
    });

    const unsubscribeReconnect = ipcBridge.realtime.reconnected.on(() => {
      void load();
    });

    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeReconnect();
    };
  }, [team_id]);

  // 普通 ACP 会话：取消息流里最新的 plan 消息。
  const planEntries = useMemo(() => {
    if (team_id) return [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message.type !== 'plan') continue;
      return message.content.entries ?? [];
    }
    return [];
  }, [messages, team_id]);

  return useMemo(() => {
    const tasks = team_id ? mapTeamTasks(teamTasks) : mapAcpPlanEntries(planEntries);
    return buildSubagentStatusView(tasks, subagents ?? []);
  }, [team_id, teamTasks, planEntries, subagents]);
};

export default useSubagentStatus;
