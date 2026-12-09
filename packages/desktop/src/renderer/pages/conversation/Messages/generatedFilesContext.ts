/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createContext, useContext } from 'react';

/**
 * Files the assistant actually created in this conversation, keyed by their
 * lower-cased base name.
 *
 * The assistant often reports a file by name only ("文件路径：`aioncore-notes.md`"),
 * with no directory — that name alone cannot be resolved to a path, so the
 * bare-text-to-link pipeline skips it. But the tool messages carry the real
 * path (`Write`'s `args.file_path`, `WriteFile`'s `result_display.file_name`),
 * so MessageList collects them once and hands the map down: a bare name that
 * matches a file the assistant wrote becomes a link to its true location, and
 * a name that matches nothing stays plain text (a link that cannot be opened
 * is worse than no link).
 */
export type GeneratedFilesMap = Map<string, string>;

export const GeneratedFilesContext = createContext<GeneratedFilesMap>(new Map());

export const useGeneratedFiles = (): GeneratedFilesMap => useContext(GeneratedFilesContext);
