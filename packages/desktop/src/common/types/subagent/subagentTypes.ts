/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Lifecycle status of a conversation-level subagent (mirrors the backend `SubagentStatus`). */
export type SubagentStatus = 'starting' | 'running' | 'completed' | 'failed' | 'cancelled';

/** One subagent entry in a conversation's roster. */
export type ISubagentItem = {
  subagent_id: string;
  parent_conversation_id: string;
  conversation_id: string;
  name: string;
  /** Short display title (may equal `task` when the agent did not supply one). */
  title?: string;
  /** The task the parent agent delegated. */
  task: string;
  status: SubagentStatus;
  error?: string;
  /** The subagent's final output (present once it completed). */
  result?: string;
  created_at: number;
  updated_at: number;
};

/** Response of `GET /api/conversations/{id}/subagents`. */
export type ISubagentListResponse = {
  parent_conversation_id: string;
  /** Whether the conversation's agent currently has the `subagent_*` tools. */
  enabled: boolean;
  subagents: ISubagentItem[];
  /** Guidance for the agent, e.g. to consolidate results and finish. */
  note?: string;
};

/** Response of the subagent enable/disable endpoints. */
export type ISubagentEnableResponse = {
  parent_conversation_id: string;
  enabled: boolean;
};

/** WS event: a subagent was accepted and is starting (`subagent.spawned`). */
export type ISubagentSpawnedEvent = {
  user_id: string;
  parent_conversation_id: string;
  subagent_id: string;
  conversation_id: string;
  name: string;
  /** Short display title for the task. */
  title?: string;
  task: string;
  created_at: number;
};

/** WS event: a subagent's status changed (`subagent.statusChanged`). */
export type ISubagentStatusChangedEvent = {
  user_id: string;
  parent_conversation_id: string;
  subagent_id: string;
  conversation_id: string;
  name: string;
  /** Short display title for the task. */
  title?: string;
  status: SubagentStatus;
  error?: string;
};
