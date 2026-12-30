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
  failed: 'red',
  deleted: 'red',
};

const TASK_STATUSES: ReadonlySet<SubagentTaskStatus> = new Set([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'deleted',
]);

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

/**
 * Subagent roster status → the shared "active subagent" state vocabulary.
 * Terminal states (completed/failed/cancelled) have no active counterpart —
 * they drop out of the list instead of pretending to still work.
 */
const SUBAGENT_ROSTER_STATE: Record<string, SubagentActiveState | undefined> = {
  starting: 'starting',
  running: 'running',
  completed: undefined,
  failed: 'blocked',
  cancelled: undefined,
};

/**
 * Maps the conversation-level subagent roster onto the active-subagent view
 * model, so a plain conversation renders through the same indicator as a team
 * conversation.
 */
export const mapSubagentRoster = (
  roster: Array<{ subagent_id: string; name: string; task: string; status: string }>
): SubagentActiveView[] => {
  const agents: SubagentActiveView[] = [];
  for (const item of roster) {
    const state = SUBAGENT_ROSTER_STATE[item.status];
    if (!state) continue;
    agents.push({
      slotId: item.subagent_id,
      name: item.name,
      taskTitle: item.task,
      state,
    });
  }
  return agents;
};

/**
 * Maps the conversation-level subagent roster onto the shared task-list view
 * model, so a spawned subagent shows up in the progress pill ("处理中 x / y"
 * with the expandable breakdown and progress bar) — the roster IS the task
 * list for a plain conversation.
 */
/**
 * The task text is often a long instruction from the parent agent. The
 * breakdown row shows only a short title; the full text is kept in `detail`
 * for the expandable view.
 */
const TASK_TITLE_MAX_CHARS = 40;

const summarizeTaskTitle = (task: string, name: string): string => {
  const trimmed = task.trim();
  if (!trimmed) return name;
  const firstLine = trimmed.split(/\r?\n/)[0].trim();
  const source = firstLine || trimmed;
  return source.length > TASK_TITLE_MAX_CHARS ? `${source.slice(0, TASK_TITLE_MAX_CHARS)}…` : source;
};

export const mapSubagentRosterTasks = (
  roster: Array<{ subagent_id: string; name: string; title?: string; task: string; status: string }>
): SubagentTaskView[] =>
  roster.map((item) => {
    const task = item.task.trim();
    // The parent agent's `title` is the intended short summary; fall back to
    // the task text when it was omitted.
    const providedTitle = item.title?.trim();
    const title = providedTitle || summarizeTaskTitle(item.task, item.name);
    // Keep the full text only when it differs from the title (avoids a
    // duplicated "detail" section for short tasks).
    const detail = task && task !== title ? task : undefined;
    return {
      id: item.subagent_id,
      title,
      detail,
      status: normalizeSubagentRosterTaskStatus(item.status),
    };
  });

/** Roster status → the shared task-list status vocabulary. */
const SUBAGENT_ROSTER_TASK_STATUS: Record<string, SubagentTaskStatus> = {
  starting: 'pending',
  running: 'in_progress',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'deleted',
};

const normalizeSubagentRosterTaskStatus = (status: string): SubagentTaskStatus =>
  SUBAGENT_ROSTER_TASK_STATUS[status] ?? 'pending';

/** Count for "active n": only starting/running counts. */
export const countActive = (agents: SubagentActiveView[]): number =>
  agents.filter((agent) => ACTIVE_STATES.has(agent.state)).length;

/** Overall task completion — numerator is completed, denominator is all tasks. */
export const completedRatio = (tasks: SubagentTaskView[]): number => {
  if (tasks.length === 0) return 0;
  return tasks.filter((task) => task.status === 'completed').length / tasks.length;
};
