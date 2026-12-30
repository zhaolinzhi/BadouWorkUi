/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  collectInjectableSkillNames,
  extractInvocableSkillNames,
  type SkillCatalogEntry,
} from '@/common/chat/slash/invocableSkills';

const skill = (name: string, source: SkillCatalogEntry['source'] = 'custom'): SkillCatalogEntry => ({
  name,
  source,
});

describe('collectInjectableSkillNames', () => {
  it('returns nothing without a catalog', () => {
    expect(collectInjectableSkillNames([], undefined)).toEqual([]);
    expect(collectInjectableSkillNames([], [])).toEqual([]);
  });

  it('lists the skills the user installed themselves', () => {
    const catalog = [
      skill('browser-skill', 'custom'),
      skill('from-extension', 'extension'),
      skill('pdf', 'builtin'),
      skill('cron', 'cron'),
    ];

    expect(collectInjectableSkillNames([], catalog)).toEqual(['browser-skill', 'from-extension']);
  });

  it('skips skills the conversation already carries', () => {
    const catalog = [skill('browser-skill', 'custom'), skill('other', 'custom')];

    expect(collectInjectableSkillNames(['browser-skill'], catalog)).toEqual(['other']);
  });

  it('ignores entries without a name', () => {
    expect(collectInjectableSkillNames([], [{ name: '  ' } as SkillCatalogEntry])).toEqual([]);
  });
});

describe('extractInvocableSkillNames', () => {
  const known = ['browser-skill', 'cron'];

  it('finds a skill invoked at the start of the message', () => {
    expect(extractInvocableSkillNames('/browser-skill open the page', known)).toEqual(['browser-skill']);
  });

  it('finds a skill invoked in the middle of the message', () => {
    expect(extractInvocableSkillNames('please /cron now', known)).toEqual(['cron']);
  });

  it('ignores names that are not skills', () => {
    expect(extractInvocableSkillNames('/compact the history', known)).toEqual([]);
  });

  it('ignores path fragments', () => {
    expect(extractInvocableSkillNames('look at /usr/local/bin', known)).toEqual([]);
  });

  it('requires the full token to match a skill name', () => {
    expect(extractInvocableSkillNames('/browser-skill-extra', known)).toEqual([]);
  });

  it('returns each skill once', () => {
    expect(extractInvocableSkillNames('/cron then /cron again', known)).toEqual(['cron']);
  });

  it('returns nothing without known skills', () => {
    expect(extractInvocableSkillNames('/browser-skill', [])).toEqual([]);
    expect(extractInvocableSkillNames('/browser-skill', known)).toEqual(['browser-skill']);
  });
});
