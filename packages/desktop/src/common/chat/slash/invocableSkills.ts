/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A skill entry of the global skills index (`GET /api/skills`).
 *
 * Only the fields this module needs are declared — the index also carries
 * location / description metadata that other call sites read on their own.
 */
export type SkillCatalogEntry = {
  name: string;
  description?: string;
  source?: string;
};

/**
 * Skill sources the user installed themselves: skills imported through
 * 技能中心（「我的技能」) and skills contributed by extensions. The builtin
 * corpus is not included — builtin skills are attached to a conversation when
 * it is created (assistant defaults / 新建对话 的技能选择), which keeps the
 * `/` menu short instead of listing the whole builtin corpus.
 */
const USER_INSTALLED_SOURCES = new Set(['custom', 'extension']);

/**
 * Skills a conversation can pull in on demand for a single turn.
 *
 * A conversation's skill snapshot (`conversation.extra.skills`) is frozen when
 * the conversation is created, so a skill imported afterwards is invisible to
 * the session's skill index. These skills are not mounted on the conversation;
 * picking one sends it with `inject_skills` so the backend injects its
 * instructions into that turn.
 */
export function collectInjectableSkillNames(
  mountedSkills: readonly string[] | undefined,
  catalog: readonly SkillCatalogEntry[] | undefined
): string[] {
  if (!catalog || catalog.length === 0) return [];
  const mounted = new Set(mountedSkills ?? []);
  const names: string[] = [];
  for (const skill of catalog) {
    const name = skill?.name?.trim();
    if (!name) continue;
    if (mounted.has(name)) continue;
    if (!skill.source || !USER_INSTALLED_SOURCES.has(skill.source)) continue;
    names.push(name);
  }
  return names;
}

/**
 * Matches a `/command` token at a word boundary. The character class mirrors
 * the slash-command controller (`/^\/([a-zA-Z0-9_-]*)$/`), so a token that the
 * `/` menu could produce is a token this parser can read back.
 */
const SLASH_TOKEN_RE = /(^|[\s,;!?()[\]{}"'`])(\/[A-Za-z0-9_-]+)/g;

/**
 * Extract the skill names the message invokes via `/<skill-name>`.
 *
 * Only names the caller knows to be skills are returned, so an agent command
 * (`/compact`, `/clear`, …) or a path fragment (`/usr/local`) never turns into
 * a skill request.
 */
export function extractInvocableSkillNames(input: string, names: readonly string[]): string[] {
  if (!input || names.length === 0) return [];
  const known = new Set(names);
  const found: string[] = [];
  const seen = new Set<string>();
  SLASH_TOKEN_RE.lastIndex = 0;
  let match = SLASH_TOKEN_RE.exec(input);
  while (match !== null) {
    const name = match[2].slice(1);
    if (known.has(name) && !seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
    match = SLASH_TOKEN_RE.exec(input);
  }
  return found;
}
