/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ISubagentItem } from '@/common/types/subagent/subagentTypes';
import type { ITeamTaskItem } from '@/common/types/team/teamTypes';
import { useEffect, useMemo, useState } from 'react';
import { useMessageList } from '@/renderer/pages/conversation/Messages/hooks';
import {
  countActive,
  mapAcpPlanEntries,
  mapSubagentRoster,
  mapSubagentRosterTasks,
  mapTeamTasks,
} from './subagentStatus';
import type { SubagentActiveView, SubagentStatusView, SubagentTaskView } from './types';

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
  /** 普通会话 id —— 会话级 subagent 的父会话。 */
  conversation_id?: string;
};

/**
 * 聚合 subagent 状态。
 *
 * Team 会话：任务来自 `ipcBridge.team.listTasks`，经 `team.taskChanged`
 * 事件增量更新。
 * 普通 ACP 会话：任务来自消息流里最新的 `plan` 消息（ACP 计划模式）；
 * 会话级 subagent 的活跃列表来自 `ipcBridge.subagent.list`，经
 * `subagent.statusChanged` 事件增量更新。
 */
export const useSubagentStatus = ({
  team_id,
  subagents,
  conversation_id,
}: UseSubagentStatusOptions): SubagentStatusView => {
  const messages = useMessageList();
  const [teamTasks, setTeamTasks] = useState<ITeamTaskItem[]>([]);
  const [subagentRoster, setSubagentRoster] = useState<ISubagentItem[]>([]);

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

  // 会话级 subagent：首次拉取 + WS 增量更新 + 断线重连后重新对齐。
  useEffect(() => {
    if (team_id || !conversation_id) return;

    let cancelled = false;

    // The roster is auxiliary information — a missing/partial bridge (older
    // backend, mocked IPC) must never break the chat UI.
    const bridge = ipcBridge.subagent;
    if (!bridge) return;

    const load = async () => {
      try {
        const list = await bridge.list.invoke({ id: conversation_id });
        if (!cancelled) setSubagentRoster(list?.subagents ?? []);
      } catch {
        // 未启用 subagent 的会话会返回空清单 —— 拉取失败同样静默降级。
        if (!cancelled) setSubagentRoster([]);
      }
    };

    void load();

    const unsubscribe = bridge.statusChanged.on((event) => {
      if (event.parent_conversation_id !== conversation_id) return;
      setSubagentRoster((prev) => {
        const index = prev.findIndex((item) => item.subagent_id === event.subagent_id);
        const next = [...prev];
        if (index === -1) {
          next.push({
            subagent_id: event.subagent_id,
            parent_conversation_id: event.parent_conversation_id,
            conversation_id: event.conversation_id,
            name: event.name,
            title: event.title,
            task: '',
            status: event.status,
            error: event.error,
            created_at: Date.now(),
            updated_at: Date.now(),
          });
          return next;
        }
        next[index] = { ...next[index], status: event.status, error: event.error };
        return next;
      });
    });

    const unsubscribeReconnect = ipcBridge.realtime?.reconnected.on(() => {
      void load();
    });

    // The spawn event carries the delegated task text — record it right away
    // so the task-list pill shows WHAT the subagent is doing, not just a name.
    const unsubscribeSpawned = bridge.spawned?.on((event) => {
      if (event.parent_conversation_id !== conversation_id) return;
      setSubagentRoster((prev) => {
        if (prev.some((item) => item.subagent_id === event.subagent_id)) return prev;
        return [
          ...prev,
          {
            subagent_id: event.subagent_id,
            parent_conversation_id: event.parent_conversation_id,
            conversation_id: event.conversation_id,
            name: event.name,
            title: event.title,
            task: event.task,
            status: 'starting',
            error: undefined,
            created_at: event.created_at,
            updated_at: event.created_at,
          },
        ];
      });
    });

    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeSpawned?.();
      unsubscribeReconnect?.();
    };
  }, [conversation_id, team_id]);

  return useMemo(() => {
    const rosterTasks = team_id ? [] : mapSubagentRosterTasks(subagentRoster);
    const planTasks = mapAcpPlanEntries(planEntries);
    // Plain conversations: the subagent roster IS the task list — a spawned
    // subagent is exactly one delegated task, so the progress pill (and its
    // progress bar) must reflect it, not just the ACP plan entries.
    const tasks = team_id ? mapTeamTasks(teamTasks) : [...rosterTasks, ...planTasks];
    const rosterAgents = team_id ? [] : mapSubagentRoster(subagentRoster);
    const activeAgents = [...(subagents ?? []), ...rosterAgents];
    return buildSubagentStatusView(tasks, activeAgents);
  }, [team_id, teamTasks, planEntries, subagents, subagentRoster]);
};

export default useSubagentStatus;
