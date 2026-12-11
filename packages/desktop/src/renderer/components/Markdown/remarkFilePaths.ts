/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { InlineCode, PhrasingContent, Root, Text } from 'mdast';

import { detectFilePaths, resolveKnownFilePath, resolveWorkspaceFilePath, toLocalFileHref } from './filePathDetection';

/**
 * Options for the remark plugin.
 *
 * `workspace` is needed for paths the assistant shortened (`.../dir/a.txt` or
 * `~/.../dir/a.txt`). `knownFiles` covers the bare file names the assistant
 * sometimes reports with no directory at all ("文件路径：`aioncore-notes.md`"):
 * a name matching a file it actually wrote resolves to that file's true path.
 */
export type RemarkFilePathsOptions = {
  /** Workspace root, used to resolve relative and `~/…` paths. */
  workspace?: string;
  /** Files the assistant wrote in the conversation, keyed by base name. */
  knownFiles?: Map<string, string>;
};

/**
 * remark plugin: turn bare file paths in prose into local-file links.
 *
 * The assistant reports the file it wrote as plain text ("文件在 /Users/me/a.docx",
 * or the path inside an inline code span), and markdown only makes *links*
 * clickable — so the path stayed dead text. This rewrites those paths into
 * `file://` links, which the markdown renderer already turns into a clickable
 * `LocalFileLink` (see `markdownUtils.ts`).
 *
 * Scope is deliberately narrow:
 * - Text inside an existing link is left alone — nesting a link in a link is
 *   invalid markdown.
 * - A path that cannot be resolved to an absolute path stays plain text, so
 *   prose that merely looks like a path is never turned into a dead link.
 * - Fenced code blocks are not text nodes; `CodeBlock` renders their paths as
 *   links below the block.
 */
/**
 * Build the remark plugin for a given workspace.
 *
 * unified calls a plugin (an "attacher") and uses the transformer it returns;
 * passing a transformer directly would make unified call it with the
 * processor instead of the tree. The workspace is baked in here so the plugin
 * list can stay a plain array of functions.
 */
export const createRemarkFilePaths =
  (options: RemarkFilePathsOptions) =>
  (): ((tree: Root) => void) =>
  (tree: Root): void => {
    walkPhrasing(tree, options);
  };

/**
 * Depth-first walk over phrasing content, rewriting text nodes in place.
 *
 * A text node's siblings are replaced in its parent's `children` array by the
 * rewritten run of nodes.
 */
const walkPhrasing = (node: Root | PhrasingContent, options: RemarkFilePathsOptions): void => {
  const children = (node as { children?: PhrasingContent[] }).children;
  if (!Array.isArray(children)) return;

  for (let index = 0; index < children.length; index++) {
    const child = children[index] as PhrasingContent & { children?: PhrasingContent[] };

    // Never rewrite inside an existing link: a link inside a link is invalid.
    if (child.type === 'link' || child.type === 'linkReference') continue;

    if (child.type === 'text') {
      const rewritten = rewriteTextNode(child, options);
      if (rewritten) {
        children.splice(index, 1, ...rewritten);
        index += rewritten.length - 1;
      }
      continue;
    }

    // An inline code span is where the assistant usually puts a path
    // ("路径：`~/…/a.txt`"). Replace it with the path as a link, keeping any
    // surrounding text as plain text.
    if (child.type === 'inlineCode') {
      const rewritten = rewriteInlineCodeNode(child, options);
      if (rewritten) {
        children.splice(index, 1, ...rewritten);
        index += rewritten.length - 1;
      }
      continue;
    }

    if (child.children) {
      walkPhrasing(child, options);
    }
  }
};

/**
 * Split one text node into text/link runs. Returns `null` when the node holds
 * no path (the common case — nothing changes).
 */
const rewriteTextNode = (node: Text, options: RemarkFilePathsOptions): PhrasingContent[] | null => {
  const resolved = resolvePaths(node.value, options);
  if (!resolved.length) return null;
  return buildRuns(node.value, resolved);
};

/**
 * Split an inline code span into text/link runs. The code styling is dropped
 * for the path itself — a blue underlined link is the point — but any text
 * around the path keeps its plain appearance.
 */
const rewriteInlineCodeNode = (node: InlineCode, options: RemarkFilePathsOptions): PhrasingContent[] | null => {
  const resolved = resolvePaths(node.value, options);
  if (!resolved.length) return null;
  return buildRuns(node.value, resolved);
};

/** A detected path together with the absolute path it resolves to. */
type ResolvedPath = {
  /** Offsets of the path within the source text. */
  start: number;
  end: number;
  /** The absolute path to open. */
  absolutePath: string;
};

/**
 * Detect the paths in a text run and resolve each one to an absolute path.
 * Unresolvable paths are dropped — they stay plain text.
 */
const resolvePaths = (value: string, options: RemarkFilePathsOptions): ResolvedPath[] => {
  const resolved: ResolvedPath[] = [];
  for (const detected of detectFilePaths(value)) {
    const absolutePath =
      resolveWorkspaceFilePath(detected.path, options.workspace) ??
      resolveKnownFilePath(detected.path, options.knownFiles);
    if (!absolutePath) continue;
    resolved.push({ start: detected.start, end: detected.end, absolutePath });
  }
  return resolved;
};

/**
 * Build the text/link run for a source string given the paths inside it.
 */
const buildRuns = (value: string, resolved: ResolvedPath[]): PhrasingContent[] => {
  const runs: PhrasingContent[] = [];
  let cursor = 0;

  for (const found of resolved) {
    if (found.start > cursor) {
      runs.push({ type: 'text', value: value.slice(cursor, found.start) });
    }
    runs.push({
      type: 'link',
      url: toLocalFileHref(found.absolutePath),
      children: [{ type: 'text', value: value.slice(found.start, found.end) }],
    });
    cursor = found.end;
  }

  if (cursor < value.length) {
    runs.push({ type: 'text', value: value.slice(cursor) });
  }

  return runs;
};
