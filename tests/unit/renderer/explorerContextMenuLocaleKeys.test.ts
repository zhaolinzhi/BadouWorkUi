/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

// The file-tree context menu used to show RAW i18n KEYS to the user.
//
// `conversation.explorer.contextMenu.copyRelativePath` / `copyAbsolutePath`
// (plus the `pathCopied` / `copyFailed` toasts) were added to all 13 locales,
// and a later "merge latest upstream" commit silently dropped them from the
// locale JSON files. The component code kept calling `t(...)`, so the menu
// rendered the literal key string instead of a label — a purely cosmetic-
// looking regression that shipped to users.
//
// Nothing caught it:
//   - the panel/container unit tests mock `t` as the identity function
//     (`t: (k) => k`), so they assert on keys, never on whether a key exists;
//   - `scripts/check-i18n.js` reports unknown keys as a WARNING and exits 0,
//     so CI stayed green.
//
// So this asserts the guard rail directly: the keys the context menu depends
// on must exist, with a non-empty value, in EVERY supported locale — read
// from `i18n-config.json` so a newly added language is covered automatically.
//
// Pure file I/O: no component is rendered, no DOM is needed.

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repoRoot = new URL('../../../', import.meta.url);

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(new URL(relativePath, repoRoot), 'utf8')) as T;
}

function localeRootUrl(): URL {
  return new URL('packages/desktop/src/renderer/services/i18n/locales/', repoRoot);
}

type I18nConfig = {
  supportedLanguages: string[];
};

function supportedLanguages(): string[] {
  return readJson<I18nConfig>('packages/desktop/src/common/config/i18n-config.json').supportedLanguages;
}

function localeDirectories(): string[] {
  return readdirSync(localeRootUrl(), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

type ConversationLocale = Record<string, unknown>;

function loadConversationLocale(language: string): ConversationLocale {
  return readJson<ConversationLocale>(
    `packages/desktop/src/renderer/services/i18n/locales/${language}/conversation.json`
  );
}

/** Resolve a dotted key path such as `explorer.contextMenu.copyRelativePath`. */
function resolveKeyPath(source: unknown, keyPath: string): unknown {
  return keyPath.split('.').reduce<unknown>((current, segment) => {
    if (current === null || typeof current !== 'object') return undefined;
    return (current as Record<string, unknown>)[segment];
  }, source);
}

// The six keys the explorer context menu (and its copy-path toasts) render.
const REQUIRED_KEYS = [
  'explorer.contextMenu.copyRelativePath',
  'explorer.contextMenu.copyAbsolutePath',
  'explorer.pathCopied',
  'explorer.copyFailed',
  'explorer.contextMenu.addToNote',
  'explorer.addToNoteComingSoon',
];

describe('explorer context menu locale keys', () => {
  it('registers every locale directory in i18n-config.json', () => {
    const languages = supportedLanguages();
    const directories = localeDirectories();

    expect(
      directories.filter((directory) => !languages.includes(directory)),
      'locale directories missing from supportedLanguages in i18n-config.json'
    ).toEqual([]);
    expect(
      languages.filter((language) => !directories.includes(language)),
      'supportedLanguages without a matching locale directory'
    ).toEqual([]);
    expect(directories.length, 'locale directory count must match supportedLanguages count').toBe(languages.length);
  });

  it('defines every explorer context menu key in every supported locale', () => {
    const languages = supportedLanguages();
    const problems: string[] = [];

    for (const language of languages) {
      const locale = loadConversationLocale(language);
      for (const keyPath of REQUIRED_KEYS) {
        const value = resolveKeyPath(locale, keyPath);
        if (value === undefined || value === null) {
          problems.push(`[${language}] missing key "${keyPath}"`);
          continue;
        }
        if (typeof value !== 'string') {
          problems.push(`[${language}] key "${keyPath}" is not a string (got ${typeof value})`);
          continue;
        }
        if (value.trim() === '') {
          problems.push(`[${language}] key "${keyPath}" is empty`);
        }
      }
    }

    expect(
      problems,
      `Explorer context menu keys are missing from locale files — the menu would render raw i18n keys:\n${problems.join('\n')}`
    ).toEqual([]);
  });
});
