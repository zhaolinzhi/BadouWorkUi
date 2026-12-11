/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SubagentActiveState,
  SubagentActiveView,
  SubagentSlotWorkLike,
  SubagentTaskStatus,
  SubagentTaskView,
} from './types';

/**
 * Task status → Arco Tag color.
 * Kept in sync with STATUS_COLOR in `pages/team/activity/TaskCard.tsx`.
 */
export const SUBAGENT_STATUS_COLORS: Record<SubagentTaskStatus, string> = {
  pending: 'gray',
  in_progress: 'arcoblue',
  completed: 'green',
  deleted: 'red',
};

const TASK_STATUSES: ReadonlySet<SubagentTaskStatus> = new Set(['pending', 'in_progress', 'completed', 'deleted']);

/** Unknown statuses always degrade to pending — never invent a new one. */
export const normalizeTaskStatus = (status: unknown): SubagentTaskStatus =>
  TASK_STATUSES.has(status as SubagentTaskStatus) ? (status as SubagentTaskStatus) : 'pending';

/** Slot states counted as "active n" — same standard as hasActiveTeamWork in teamSendRuntime.ts. */
const ACTIVE_STATES: ReadonlySet<SubagentActiveState> = new Set(['starting', 'running']);

/** Slot states listed in the expand panel (excludes idle: slots not working at all). */
const LISTED_STATES: ReadonlySet<SubagentActiveState> = new Set(['starting', 'running', 'queued', 'paused', 'blocked']);

export const mapTeamTasks = (
  tasks: Array<{ id: string; subject: string; status: string; owner?: string }>
): SubagentTaskView[] =>
  tasks.map((task) => ({
    id: task.id,
    title: task.subject,
    status: normalizeTaskStatus(task.status),
    owner: task.owner,
  }));

export const mapAcpPlanEntries = (entries: Array<{ content: string; status: string }>): SubagentTaskView[] =>
  entries.map(
    (entry, index): SubagentTaskView => ({
      id: `plan-${index}`,
      title: entry.content,
      status: normalizeTaskStatus(entry.status),
      owner: undefined,
    })
  );

/**
 * Builds the "running subagents" list from the team's slot work states.
 * `nameBySlot` resolves slot ids into display names; missing entries fall back
 * to the slot id itself.
 */
export const buildActiveAgents = (
  slotWork: SubagentSlotWorkLike[],
  nameBySlot: Record<string, string>
): SubagentActiveView[] =>
  slotWork
    .filter((work) => LISTED_STATES.has(work.state as SubagentActiveState))
    .map((work) => ({
      slotId: work.slot_id,
      name: nameBySlot[work.slot_id] ?? work.slot_id,
      state: work.state as SubagentActiveState,
    }));

/** Count for "active n": only starting/running counts. */
export const countActive = (agents: SubagentActiveView[]): number =>
  agents.filter((agent) => ACTIVE_STATES.has(agent.state)).length;

/** Overall task completion — numerator is completed, denominator is all tasks. */
export const completedRatio = (tasks: SubagentTaskView[]): number => {
  if (tasks.length === 0) return 0;
  return tasks.filter((task) => task.status === 'completed').length / tasks.length;
};
