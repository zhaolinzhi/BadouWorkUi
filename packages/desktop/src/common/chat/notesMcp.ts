/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared identifiers for the built-in `badouwork-notes` MCP server.
 *
 * The server lets an agent read, search, create and re-file the user's notes.
 * It runs as a standalone stdio process (see `builtinMcp/notesServer.ts`) and
 * reaches the backend through the local notes bridge (see `builtinMcp/notesBridge.ts`).
 *
 * Both the main process (which registers the MCP server and starts the bridge)
 * and the renderer (which attaches the server to a conversation) need to agree
 * on these names, so they live in `common/`.
 */

/** Name of the built-in MCP server that exposes the note tools. */
export const NOTES_MCP_SERVER_NAME = 'badouwork-notes';

/**
 * Env var carrying the notes bridge URL.
 *
 * The bridge lives in the Electron main process and listens on an ephemeral
 * port, so the address cannot be known before the app starts. It travels to
 * the MCP process by **process inheritance** (Electron main → aioncore →
 * agent CLI → MCP server) — the same contract the in-app browser MCP relies
 * on. It is deliberately NOT stored in the MCP row: the row is written before
 * the bridge exists, and the backend port behind the bridge moves whenever the
 * backend restarts.
 */
export const NOTES_BRIDGE_URL_ENV = 'AIONUI_NOTES_BRIDGE_URL';

/** Env var carrying the notes bridge token. Same inheritance path as the URL. */
export const NOTES_BRIDGE_TOKEN_ENV = 'AIONUI_NOTES_BRIDGE_TOKEN';

/** The MCP servers the conversation-creation path deals with. */
export type McpServerLike = {
  id: string;
  name: string;
  builtin?: boolean;
  /** The user's own on/off switch for this server (Settings > Tools). */
  enabled?: boolean;
};

/**
 * Find the notes MCP server among the available servers.
 *
 * Matched by NAME, not id: server ids are generated per install and differ
 * between machines, while the name is the stable contract.
 *
 * @param servers - The MCP servers available to the conversation.
 * @returns The notes server, or `undefined` when it is not registered.
 */
export function findNotesServer<T extends McpServerLike>(servers: readonly T[] | undefined | null): T | undefined {
  if (!servers?.length) return undefined;
  const target = NOTES_MCP_SERVER_NAME.toLowerCase();
  return servers.find((server) => server.name?.trim().toLowerCase() === target);
}

/**
 * Decide whether the notes server must be force-attached to a session.
 *
 * The backend loads only the MCP servers a conversation explicitly selects —
 * it never pulls in every enabled server — and it hard-excludes builtin rows
 * from the repo-backed resolver (`mcp_resolve.rs`:
 * `if !selected || row.builtin { continue; }`). A builtin server can
 * therefore only reach the agent through the inline session snapshot the
 * renderer builds at conversation-creation time.
 *
 * The server is force-attached when it is registered but the current
 * selection does not already include it.
 *
 * A server the user switched off in Settings > Tools is **not** attached:
 * the force-attach fills a gap (the row is builtin, so the resolver skips
 * it), it does not overrule an explicit "off".
 *
 * @param servers - Every MCP server available to the conversation.
 * @param selectedIds - Ids of the servers currently selected.
 * @returns The notes server when it needs force-attaching, else undefined.
 */
export function resolveNotesServerToAttach<T extends McpServerLike>(
  servers: readonly T[] | undefined | null,
  selectedIds: readonly string[] | undefined | null
): T | undefined {
  const server = findNotesServer(servers);
  if (!server) return undefined;
  if (server.enabled === false) return undefined;
  if (selectedIds?.includes(server.id)) return undefined;
  return server;
}
