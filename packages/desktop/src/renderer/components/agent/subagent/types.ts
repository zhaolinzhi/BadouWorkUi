/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITeamSlotWork } from '@/common/types/team/teamTypes';

/** Normalized task status. Team tasks and ACP plan entries share the same vocabulary. */
export type SubagentTaskStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'deleted';

/** View model of a single task. */
export type SubagentTaskView = {
  id: string;
  /** Short display title (one line, no wrapping). */
  title: string;
  /** Full task text, shown when the user expands the row. */
  detail?: string;
  status: SubagentTaskStatus;
  /** Slot id of the subagent responsible for the task (absent in plain conversations). */
  owner?: string;
};

/** Run state of an active subagent. */
export type SubagentActiveState = 'running' | 'starting' | 'queued' | 'paused' | 'blocked';

/** View model of a single active subagent. */
export type SubagentActiveView = {
  slotId: string;
  name: string;
  /** Title of the task this subagent is currently executing. */
  taskTitle?: string;
  state: SubagentActiveState;
};

/** Data-source-agnostic aggregate view model. */
export type SubagentStatusView = {
  tasks: SubagentTaskView[];
  /** Number of in-progress tasks. */
  runningCount: number;
  /** Total number of tasks. */
  totalCount: number;
  /** Number of subagents counted as "active n" (state starting/running). */
  activeCount: number;
  /** All running subagents listed in the expand panel (including queued/paused/blocked). */
  activeAgents: SubagentActiveView[];
};

/** Minimal team slot work shape needed to build the active subagent list. */
export type SubagentSlotWorkLike = Pick<ITeamSlotWork, 'slot_id' | 'state'>;
