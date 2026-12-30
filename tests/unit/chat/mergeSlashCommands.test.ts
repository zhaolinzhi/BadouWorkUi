/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { buildGuidSlashCommands } from '@/common/chat/slash/guidSlashCommands';
import { buildSkillSlashCommands, mergeSlashCommands } from '@/common/chat/slash/mergeSlashCommands';
import type { SlashCommandItem } from '@/common/chat/slash/types';

const builtin = (name: string): SlashCommandItem => ({
  name,
  description: `builtin ${name}`,
  kind: 'builtin',
  source: 'builtin',
});
const acp = (name: string): SlashCommandItem => ({ name, description: `acp ${name}`, kind: 'template', source: 'acp' });

describe('buildSkillSlashCommands', () => {
  it('returns nothing when no skills are loaded', () => {
    expect(buildSkillSlashCommands(undefined, undefined, new Map(), 'Skill')).toEqual([]);
    expect(buildSkillSlashCommands([], [], new Map(), 'Skill')).toEqual([]);
  });

  it('maps each loaded skill to an insert-style template command', () => {
    const commands = buildSkillSlashCommands(
      ['cron', 'officecli'],
      undefined,
      new Map([['cron', 'Scheduled tasks']]),
      'Skill'
    );

    expect(commands).toEqual([
      { name: 'cron', description: 'Scheduled tasks', kind: 'template', source: 'skill', selectionBehavior: 'insert' },
      // No indexed description → falls back to the provided label.
      { name: 'officecli', description: 'Skill', kind: 'template', source: 'skill', selectionBehavior: 'insert' },
    ]);
  });

  it('lists injectable skills after the mounted ones', () => {
    const commands = buildSkillSlashCommands(
      ['cron'],
      ['browser-skill'],
      new Map([['browser-skill', 'Automate Chromium']]),
      'Skill'
    );

    expect(commands.map((command) => command.name)).toEqual(['cron', 'browser-skill']);
    expect(commands[1]).toMatchObject({ description: 'Automate Chromium', source: 'skill' });
  });

  it('does not repeat a skill that is both mounted and injectable', () => {
    const commands = buildSkillSlashCommands(['cron'], ['cron', 'browser-skill'], new Map(), 'Skill');

    expect(commands.map((command) => command.name)).toEqual(['cron', 'browser-skill']);
  });
});

describe('mergeSlashCommands', () => {
  it('keeps priority builtin > acp > skills on name collisions', () => {
    const skills = buildSkillSlashCommands(['copy', 'cron'], undefined, new Map(), 'Skill');
    const merged = mergeSlashCommands([builtin('copy')], [acp('copy'), acp('review')], skills);

    // `copy` exists in all three groups; builtin wins.
    expect(merged.find((c) => c.name === 'copy')?.source).toBe('builtin');
    // ACP-only command survives.
    expect(merged.find((c) => c.name === 'review')?.source).toBe('acp');
    // Skill-only command is appended.
    expect(merged.find((c) => c.name === 'cron')?.source).toBe('skill');
    // No duplicates.
    expect(merged.map((c) => c.name)).toEqual(['copy', 'review', 'cron']);
  });

  it('surfaces session skills when there are no other commands', () => {
    const skills = buildSkillSlashCommands(['cron'], undefined, new Map([['cron', 'Scheduled tasks']]), 'Skill');
    const merged = mergeSlashCommands([], [], skills);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: 'cron', source: 'skill', selectionBehavior: 'insert' });
  });
});

describe('buildGuidSlashCommands', () => {
  it('lists agent commands and selected skills side by side', () => {
    const commands = buildGuidSlashCommands({
      builtinCommands: [builtin('open')],
      agentCommands: [acp('review'), acp('cron')],
      selectedSkills: ['cron', 'officecli'],
      descriptionByName: new Map([
        ['cron', 'Scheduled tasks'],
        ['officecli', 'Office automation'],
      ]),
      skillFallbackDescription: 'Skill',
    });

    // Agent commands and skills cover different things: advertising the former
    // must not hide the latter. `cron` collides and the agent command wins.
    expect(commands.map((command) => `${command.source}:${command.name}`)).toEqual([
      'builtin:open',
      'acp:review',
      'acp:cron',
      'skill:officecli',
    ]);
  });

  it('lists user-installed skills that the new conversation will not carry', () => {
    const commands = buildGuidSlashCommands({
      builtinCommands: [builtin('open')],
      agentCommands: [acp('compact')],
      selectedSkills: [],
      injectableSkills: ['browser-skill'],
      descriptionByName: new Map([['browser-skill', 'Automate Chromium']]),
      skillFallbackDescription: 'Skill',
    });

    expect(commands.map((command) => `${command.source}:${command.name}`)).toEqual([
      'builtin:open',
      'acp:compact',
      'skill:browser-skill',
    ]);
    expect(commands[2]).toMatchObject({ description: 'Automate Chromium', selectionBehavior: 'insert' });
  });

  it('falls back to selected skills when agent metadata has no commands', () => {
    const commands = buildGuidSlashCommands({
      builtinCommands: [builtin('open')],
      agentCommands: [],
      selectedSkills: ['cron'],
      descriptionByName: new Map([['cron', 'Scheduled tasks']]),
      skillFallbackDescription: 'Skill',
    });

    expect(commands.map((command) => `${command.source}:${command.name}`)).toEqual(['builtin:open', 'skill:cron']);
  });
});
