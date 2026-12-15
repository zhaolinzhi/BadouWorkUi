/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Which localStorage keys hold the signed-in account's data.
 *
 * An account switch must drop these: they belong to the account that is being
 * signed out, and leaving them behind would show the next account the
 * previous one's sidebar state, workspace list and preview panes.
 *
 * The lists are deliberately explicit rather than pattern-based. A catch-all
 * ("clear everything that looks like it might be account data") would either
 * miss a key or take the user's device preferences with it.
 *
 * This module also owns the external identity itself — the `external_auth`
 * key, the {@link ExternalAuthPayload} shape and the read/write helpers
 * around it. Both platforms store the same payload there (desktop writes it
 * after the deep-link sign-in, web after the AIPaaS login form), so the
 * shape and its accessors live in one place rather than next to each of the
 * two writers.
 */

/**
 * The localStorage key that holds the signed-in identity (token + user).
 *
 * It lives here rather than in `AuthContext` because both sides need it: the
 * provider writes and reads it, and the account-state reset has to know
 * whether to keep it (an account switch) or drop it (a sign-out).
 */
export const EXTERNAL_AUTH_STORAGE_KEY = 'external_auth';

/**
 * The signed-in identity as it is stored under {@link EXTERNAL_AUTH_STORAGE_KEY}.
 *
 * Desktop (deep-link login) and web (AIPaaS account form) write the same
 * shape, so it lives here too: a copy of the shape in one of the two writers
 * would let them drift apart, and the drift would be silent — the writer
 * stores a payload the reader cannot parse, so the session is lost right
 * after a "successful" login.
 */
export type ExternalAuthPayload = {
  token: string;
  userId: string;
  username: string;
};

/**
 * Persist the signed-in identity.
 *
 * Errors are not swallowed: a storage that refuses the write (private mode,
 * quota) must not look like a successful sign-in. Callers decide how to
 * report it.
 *
 * @param payload The identity to store.
 */
export function writeExternalAuth(payload: ExternalAuthPayload): void {
  localStorage.setItem(EXTERNAL_AUTH_STORAGE_KEY, JSON.stringify(payload));
}

/**
 * Read the signed-in identity back.
 *
 * Every field must be a non-empty string — a half-written payload is treated
 * as "not signed in" rather than as a broken session.
 *
 * @returns The stored identity, or null when it is missing or incomplete.
 */
export function readExternalAuth(): ExternalAuthPayload | null {
  try {
    const raw = localStorage.getItem(EXTERNAL_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExternalAuthPayload>;
    if (typeof parsed.token !== 'string' || !parsed.token) return null;
    if (typeof parsed.userId !== 'string' || !parsed.userId) return null;
    if (typeof parsed.username !== 'string' || !parsed.username) return null;
    return { token: parsed.token, userId: parsed.userId, username: parsed.username };
  } catch (error) {
    console.error('Failed to read external_auth:', error);
    return null;
  }
}

/**
 * Keys that hold the signed-in account's data. Matched exactly.
 *
 * Deliberately NOT listed: theme, language, font size, sidebar order, the
 * workspace-collapse preference and the other UI settings — they are device
 * preferences, not account settings, and the user expects them to survive a
 * sign-out.
 */
export const ACCOUNT_STORAGE_KEYS: readonly string[] = [
  // The signed-in identity itself.
  EXTERNAL_AUTH_STORAGE_KEY,
  // Sidebar / workspace state that belongs to the account.
  'team-pinned-ids',
  'grouped-history-collapsed-sections',
  'conversation.historySearch.recentKeywords',
  'aionui_workspace_expansion',
  'aionui_workspace_update_time',
  'aionui:recent-workspaces',
];

/**
 * Key prefixes that hold the signed-in account's data.
 *
 * The key continues after the prefix — e.g. `preview-ui:conversation-1`.
 */
export const ACCOUNT_STORAGE_KEY_PREFIXES: readonly string[] = [
  // Per-team pending-permission markers.
  'team-pending-permissions-',
  // Preview panes are scoped to the account's projects.
  'preview-ui:',
];

/**
 * Whether a localStorage key holds account data.
 *
 * @param key The key to test.
 */
export function isAccountStorageKey(key: string): boolean {
  if (ACCOUNT_STORAGE_KEYS.includes(key)) return true;
  return ACCOUNT_STORAGE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}
