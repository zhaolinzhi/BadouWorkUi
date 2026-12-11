/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Detection of bare file paths inside assistant markdown.
 *
 * Agents routinely report the file they just wrote as plain text — a fenced
 * code block holding the absolute path, or a `~/...` shorthand. Markdown only
 * makes *links* clickable, so those paths stayed dead text: the user had to
 * copy them into a terminal.
 *
 * The rule here is deliberately conservative: only text that is unmistakably a
 * file path becomes a link. A loose rule (anything containing a slash) would
 * turn ordinary prose like "输入/输出" into a broken link.
 */

/** A path found in plain text, with the offsets it occupies. */
export interface DetectedFilePath {
  /** The path exactly as it appeared in the text. */
  path: string;
  /** Index of the first character of the path within the source text. */
  start: number;
  /** Index one past the last character of the path. */
  end: number;
}

/**
 * Anything with a URL scheme is a link, not a file path.
 *
 * The scheme needs at least two characters: a single letter followed by a
 * colon is a Windows drive (`C:\work\a.docx`), not a scheme.
 */
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]+:/i;

/**
 * A trailing segment that looks like a file name: `report.docx`, `main.ts`,
 * `notes.md`. Requires a dot followed by at least one non-dot character, so
 * `2026/12/07` and `输入/输出` are not mistaken for files.
 */
const FILE_EXTENSION_PATTERN = /[^/\\]*\.[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Absolute POSIX path: `/Users/...`, `/home/...`, `/var/...`. */
const ABSOLUTE_POSIX_PATTERN = /^\/[^\s]*$/;

/** Windows drive path: `C:\dir\file.txt` or `C:/dir/file.txt`. */
const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:[\\/][^\s]*$/;

/**
 * Characters that end a path. A path never contains whitespace, so a run of
 * non-whitespace characters is the longest possible candidate.
 */
const PATH_TOKEN_PATTERN = /[^\s"'`<>|]+/g;

/**
 * Trailing punctuation that commonly follows a path in prose — ASCII and CJK
 * alike, since the assistant writes Chinese replies.
 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>。，；：！？、）》」』]+$/;

/**
 * Whether a path is already absolute (POSIX or Windows drive) and therefore
 * usable as-is, without knowing the workspace.
 */
export const isAbsoluteFilePath = (path: string): boolean =>
  ABSOLUTE_POSIX_PATTERN.test(path) || WINDOWS_DRIVE_PATTERN.test(path);

/**
 * The elided-prefix shorthand an assistant uses to shorten a path, e.g.
 * `.../claude-temp-1d1240e5/accounts.txt` (sometimes written `~/.../…`). The
 * `...` stands for the directories it left out, so the path cannot be used
 * verbatim — it has to be re-anchored on the workspace.
 */
const ELIDED_PREFIX_PATTERN = /^(?:~\/)?\.\.\.\/(.+)$/;

/**
 * Re-anchor an elided-prefix path (`.../a/b/c.txt`) on the workspace.
 *
 * The assistant elides the middle of a path, but keeps the tail. The tail
 * usually *starts* with the workspace's own directory name
 * (`…/claude-temp-1d1240e5/accounts.txt` against a workspace that ends in
 * `claude-temp-1d1240e5`), so the elided part can be recovered: find the
 * longest prefix of the tail that matches the workspace's trailing segments,
 * and re-join the rest onto the workspace.
 *
 * Returns `null` when the tail does not line up with the workspace — the path
 * stays plain text rather than becoming a link that cannot be opened.
 */
export const resolveElidedPath = (rawPath: string, workspace: string | undefined): string | null => {
  if (!workspace) return null;

  const match = ELIDED_PREFIX_PATTERN.exec(rawPath);
  if (!match) return null;

  const tailSegments = match[1].split('/').filter(Boolean);
  if (!tailSegments.length) return null;

  // Split without dropping the leading empty segment: an absolute path keeps
  // its leading slash when the segments are joined back together.
  const workspaceSegments = workspace.replace(/\\/g, '/').replace(/\/+$/, '').split('/');
  if (!workspaceSegments.length) return null;

  // Longest prefix of the tail that matches the workspace's trailing segments.
  const maxOverlap = Math.min(tailSegments.length, workspaceSegments.length);
  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    const head = tailSegments.slice(0, overlap).join('/');
    const workspaceTail = workspaceSegments.slice(workspaceSegments.length - overlap).join('/');
    if (head !== workspaceTail) continue;
    return [...workspaceSegments, ...tailSegments.slice(overlap)].join('/');
  }

  return null;
};

/**
 * Resolve a file name that carries no directory at all to the workspace root.
 *
 * An agent that generates a file through a script (not a Write/Edit tool)
 * usually reports it as a bare name plus "（位于当前工作目录）" — the file lives
 * directly under the workspace. `knownFiles` cannot cover these: the tool
 * messages never mention the path. The guess can miss (a file actually in a
 * sub-directory), in which case the preview shows its not-found state; that is
 * still better than a dead plain-text path.
 */
const resolveBareNameInWorkspace = (rawPath: string, workspace: string | undefined): string | null => {
  if (!workspace) return null;
  // Only a bare name: something with a separator is a real relative path that
  // we deliberately do not guess about.
  if (rawPath.includes('/') || rawPath.includes('\\')) return null;
  if (!FILE_EXTENSION_PATTERN.test(rawPath)) return null;
  return `${workspace.replace(/[\\/]+$/, '')}/${rawPath}`;
};

/**
 * Resolve a detected path to an absolute path, or `null` when it cannot be
 * resolved.
 *
 * - Absolute paths resolve to themselves.
 * - Elided-prefix paths (`.../a/b.txt`, `~/.../a/b.txt`) are re-anchored on the
 *   workspace (see {@link resolveElidedPath}).
 * - A bare file name resolves to the workspace root (see
 *   {@link resolveBareNameInWorkspace}).
 * - Anything else stays unresolved: a relative path cannot be told apart from
 *   ordinary prose that happens to contain a slash, so it is not linked.
 */
export const resolveWorkspaceFilePath = (rawPath: string, workspace: string | undefined): string | null => {
  if (!rawPath) return null;
  if (isAbsoluteFilePath(rawPath)) return rawPath;
  return resolveElidedPath(rawPath, workspace) ?? resolveBareNameInWorkspace(rawPath, workspace);
};

/**
 * Resolve a bare file name against the list of files the assistant actually
 * wrote in this conversation.
 *
 * The assistant sometimes reports a file by name only ("文件路径：`aioncore-notes.md`"),
 * with no directory at all. A name cannot be resolved on its own, but the tool
 * messages carry the real path — so a name that matches a written file becomes
 * a link to its true location, and a name that matches nothing stays plain
 * text (a link that cannot be opened is worse than no link).
 */
export const resolveKnownFilePath = (rawPath: string, knownFiles: Map<string, string> | undefined): string | null => {
  if (!knownFiles || knownFiles.size === 0) return null;
  if (isAbsoluteFilePath(rawPath)) return null; // handled by the workspace path resolver
  const base = rawPath.split(/[\\/]/).pop();
  if (!base) return null;
  return knownFiles.get(base.toLowerCase()) ?? null;
};

/**
 * Whether a bare token is a file path we are willing to link.
 *
 * Accepted:
 * - absolute POSIX paths (`/Users/me/a.docx`)
 * - Windows drive paths (`C:\work\a.docx`)
 * - `~`-prefixed paths (`~/.../a.docx`)
 * - relative paths that carry a file extension (`src/a.ts`, `docs/readme.md`)
 *
 * Rejected: URLs, bare words, Chinese prose containing a slash, and paths whose
 * last segment has no extension (directories).
 */
export const isLikelyFilePath = (token: string): boolean => {
  if (!token) return false;
  if (URL_SCHEME_PATTERN.test(token)) return false;
  // `file:` is a scheme too, but a bare `file://…` in prose is still a path
  // reference; the markdown link renderer handles the `file://` form already.
  if (/^file:/i.test(token)) return false;

  const trimmed = token.replace(TRAILING_PUNCTUATION, '');
  if (!trimmed) return false;

  if (ABSOLUTE_POSIX_PATTERN.test(trimmed)) return true;
  if (WINDOWS_DRIVE_PATTERN.test(trimmed)) return true;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return true;

  // A file name — bare (`report.docx`) or under a path (`docs/report.docx`).
  // A bare name can only become a link if it resolves through `knownFiles`;
  // that check happens later, so a name that matches no written file still
  // stays plain text.
  return FILE_EXTENSION_PATTERN.test(trimmed);
};

/**
 * Find every file path in a block of plain text.
 *
 * Quoted paths (`open "…/a.docx"`) are handled: the quotes are part of the
 * surrounding token scan, so the path inside them is still found — the quotes
 * simply stay outside the match.
 */
export const detectFilePaths = (text: string): DetectedFilePath[] => {
  if (!text) return [];

  const found: DetectedFilePath[] = [];
  PATH_TOKEN_PATTERN.lastIndex = 0;

  for (let match = PATH_TOKEN_PATTERN.exec(text); match !== null; match = PATH_TOKEN_PATTERN.exec(text)) {
    const token = match[0];
    const tokenStart = match.index;

    // The token may carry trailing punctuation ("a.docx.") that is not part of
    // the path — trim it and shrink the match accordingly.
    const withoutTrailing = token.replace(TRAILING_PUNCTUATION, '');
    if (!withoutTrailing || withoutTrailing.length === token.length) {
      // No trailing punctuation: the whole token is the candidate.
      if (isLikelyFilePath(token)) {
        found.push({ path: token, start: tokenStart, end: tokenStart + token.length });
      }
      continue;
    }

    if (isLikelyFilePath(withoutTrailing)) {
      found.push({
        path: withoutTrailing,
        start: tokenStart,
        end: tokenStart + withoutTrailing.length,
      });
    }
  }

  return found;
};

/**
 * Turn a detected path into a `file://` href the markdown link renderer
 * already understands (`resolveLocalFileLinkReference` → `LocalFileLink`).
 *
 * `~` is expanded by the caller before this point (it needs the workspace
 * root); an unexpanded `~` would resolve to a path that does not exist.
 */
export const toLocalFileHref = (filePath: string): string => {
  const normalized = filePath.replace(/\\/g, '/');
  const withScheme = /^[A-Za-z]:\//.test(normalized) ? `file:///${normalized}` : `file://${normalized}`;
  return encodeURI(withScheme);
};
