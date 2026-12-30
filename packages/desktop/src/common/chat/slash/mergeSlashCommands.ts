/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SlashCommandItem } from './types';

/**
 * Builds slash command items for the skills a conversation can invoke.
 * Skills are inserted as `/name ` templates (never executed immediately) so
 * the user can add arguments before sending.
 *
 * Two groups end up in the menu:
 * - `mountedSkills` — the skills frozen into the conversation's snapshot. The
 *   agent already knows them and loads them on demand.
 * - `injectableSkills` — skills the conversation does not carry (imported
 *   after it was created). Picking one sends it with the turn so the backend
 *   injects its instructions for that turn only.
 *
 * @param mountedSkills - Skill names mounted on the conversation (snapshot).
 * @param injectableSkills - Skill names that can be pulled in per turn.
 * @param descriptionByName - Optional map from skill name to a human-readable
 *   description (from the global skills index). Names missing here fall back to
 *   `fallbackDescription`.
 * @param fallbackDescription - Shown when a skill has no indexed description.
 */
export function buildSkillSlashCommands(
  mountedSkills: readonly string[] | undefined,
  injectableSkills: readonly string[] | undefined,
  descriptionByName: ReadonlyMap<string, string>,
  fallbackDescription: string
): SlashCommandItem[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const name of [...(mountedSkills ?? []), ...(injectableSkills ?? [])]) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  if (names.length === 0) {
    return [];
  }
  return names.map((name) => ({
    name,
    description: descriptionByName.get(name) ?? fallbackDescription,
    kind: 'template',
    source: 'skill',
    selectionBehavior: 'insert',
  }));
}

/**
 * Merges the slash command groups into a single de-duplicated list. Earlier
 * groups win on name collisions, so the intended priority is:
 * builtin > ACP agent commands > session skills.
 */
export function mergeSlashCommands(
  builtin: readonly SlashCommandItem[],
  acp: readonly SlashCommandItem[],
  skills: readonly SlashCommandItem[]
): SlashCommandItem[] {
  const map = new Map<string, SlashCommandItem>();
  for (const group of [builtin, acp, skills]) {
    for (const command of group) {
      if (!map.has(command.name)) {
        map.set(command.name, command);
      }
    }
  }
  return Array.from(map.values());
}
