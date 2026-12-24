/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure definition of the note tools: schemas, descriptions and result builders.
 *
 * Kept separate from the stdio server so it can be unit tested without
 * booting an MCP transport — same split as `askUserTool.ts`.
 *
 * The wording of every description is model-facing: it is what the agent
 * reads to decide which tool to call and how to page through a long note.
 */

import { z } from 'zod';

/** The id of a note, as returned by `note_search` / `note_create`. */
const NOTE_ID_SCHEMA = z.string().min(1).describe('The id of the note. Get it from note_search or note_create.');

/** The id of a category (notebook), as returned by `notebook_list`. */
const NOTEBOOK_ID_SCHEMA = z.string().min(1).describe('The id of the category (notebook). Get it from notebook_list.');

export const NOTE_GET_SCHEMA = {
  note_id: NOTE_ID_SCHEMA,
};

export const NOTE_READ_SCHEMA = {
  note_id: NOTE_ID_SCHEMA,
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Character offset to start reading from. 0 means the beginning of the note.'),
  length: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      'How many characters to read. Pick a size that fits your remaining context — roughly half your context window is a safe ceiling for one note.'
    ),
};

export const NOTE_SEARCH_SCHEMA = {
  keyword: z.string().min(1).describe('The word or phrase to look for in the user notes.'),
  limit: z.number().int().min(1).max(100).optional().describe('Maximum number of hits to return. Defaults to 20.'),
};

export const NOTE_CREATE_SCHEMA = {
  title: z.string().min(1).describe('The title of the new note.'),
  content: z.string().describe('The Markdown body of the new note.'),
  notebook_id: NOTEBOOK_ID_SCHEMA.optional().describe(
    'Category to file the note under. Omit for an uncategorized note.'
  ),
  tags: z.array(z.string()).optional().describe('Tags for the new note.'),
  summary: z.string().optional().describe('A one-line summary. Omit to derive one from the content.'),
};

export const NOTEBOOK_LIST_SCHEMA = {};

export const NOTE_MOVE_SCHEMA = {
  note_id: NOTE_ID_SCHEMA,
  notebook_id: NOTEBOOK_ID_SCHEMA,
};

export const NOTE_UPDATE_SCHEMA = {
  note_id: NOTE_ID_SCHEMA,
  title: z.string().min(1).optional().describe('The new title. Omit to keep the current one.'),
  content: z
    .string()
    .optional()
    .describe('The complete new Markdown body. Replaces the whole note — not a patch, not a fragment.'),
  tags: z.array(z.string()).optional().describe('The complete new tag list. Replaces every tag. Omit to keep them.'),
};

export const NOTE_GET_DESCRIPTION = `Read one note: its title, summary, tags, category and full Markdown body.

Use this once you already know the note id — for example after note_search told you which note holds something.

The body comes back in full. If the note turns out to be very long, prefer note_read and page through it instead of pulling the whole thing into your context.`;

export const NOTE_READ_DESCRIPTION = `Read one page of a note's Markdown body, by character offset.

Use this for long notes: you get only the slice you ask for, so a big note never floods your context.

How to page: start with offset 0 and a length that fits your remaining context (half your context window is a safe ceiling for one note). While the response says has_more is true, call it again with offset = offset + length to continue. The response also carries total_chars, the full length of the note.`;

export const NOTE_SEARCH_DESCRIPTION = `Search the user's notes by keyword.

Matches note titles, summaries and note bodies. Returns the id, title and summary of each hit, newest first — enough to pick the right note before reading it.

Start here whenever the user refers to something they wrote down ("that note about the release checklist"). An empty result means no note mentions the keyword.`;

export const NOTE_CREATE_DESCRIPTION = `Create a new note with Markdown content.

Returns the id of the new note so it can be read or moved later.

Pass notebook_id to file the note under a category — call notebook_list first to get a valid id. Omit it for an uncategorized note.`;

export const NOTEBOOK_LIST_DESCRIPTION = `List the user's note categories (notebooks) with their ids and names.

Call this before note_create or note_move so you use a real category id, and to show the user which categories exist.`;

export const NOTE_MOVE_DESCRIPTION = `Move a note into a specific category (notebook).

Pass the note id and the target category id — call notebook_list to get one. Only the note's category changes; its title and body are left untouched.`;

export const NOTE_UPDATE_DESCRIPTION = `Rewrite a note the user already has.

\`content\` replaces the note's body WHOLESALE — it is the complete new Markdown, not a patch and not a fragment. Read the note first (note_get, or note_read for a long one), make the change, then send the whole body back. Sending only the new paragraph silently destroys the rest of the note.

Only the fields you pass are changed; everything else keeps its current value. To file the note under another category use note_move instead.

The body you send wins over whatever is in the note now — if the user edited it after you read it, your version replaces their edit too. Re-read immediately before writing when that matters.`;

/** A tool result carrying a JSON payload the model can read. */
export type NotesToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

/**
 * Count characters the way the backend does.
 *
 * `String.length` counts UTF-16 code units, so an emoji counts as two — while
 * the backend counts Unicode code points. The two numbers must agree: the
 * offsets the model feeds back to `note_read` are code-point offsets.
 */
export const countChars = (text: string): number => [...text].length;

/** Build a successful tool result from a JSON-serializable payload. */
export function buildNotesToolResult(payload: unknown): NotesToolResult {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

/**
 * Build a failed tool result.
 *
 * The message is what the agent reads to recover, so it says what went wrong
 * instead of just "error".
 */
export function buildNotesToolError(message: string): NotesToolResult {
  return {
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
    isError: true,
  };
}

/** The payload shape `note_get` returns. */
export type NoteGetPayload = {
  id: string;
  title: string;
  summary?: string;
  tags: string[];
  notebook_id?: string;
  total_chars: number;
  content: string;
};

/** The fields `note_update` accepts, as the model sent them. */
export type NoteUpdateInput = {
  title?: string;
  content?: string;
  tags?: string[];
};

/**
 * Turn "the fields the model actually passed" into the backend PUT body.
 *
 * A field the model did not pass must be **absent** from the body — the
 * endpoint is a partial update, but a `title: undefined` that survives
 * serialization would read as "clear the title" on the backend. So the
 * absent-field filtering happens here, once, instead of at every call site.
 *
 * Returns `null` when there is nothing to change — the caller turns that into
 * a tool error rather than firing a pointless PUT.
 */
export const buildNoteUpdateParams = (
  input: NoteUpdateInput
): { params: { title?: string; content?: string; tags?: string[] }; changedFields: string[] } | null => {
  const params: { title?: string; content?: string; tags?: string[] } = {};
  const changedFields: string[] = [];

  if (input.title !== undefined) {
    params.title = input.title;
    changedFields.push('title');
  }
  if (input.content !== undefined) {
    params.content = input.content;
    changedFields.push('content');
  }
  if (input.tags !== undefined) {
    params.tags = input.tags;
    changedFields.push('tags');
  }

  return changedFields.length > 0 ? { params, changedFields } : null;
};

/** The payload shape `note_update` returns. */
export type NoteUpdatePayload = {
  id: string;
  title: string;
  notebook_id?: string;
  tags: string[];
  /** Which fields the call actually changed — the model gets told what landed. */
  changed_fields: string[];
};

/** The payload shape `note_read` returns. */
export type NoteReadPayload = {
  id: string;
  title: string;
  offset: number;
  length: number;
  total_chars: number;
  has_more: boolean;
  content: string;
};

/** One hit of `note_search`. */
export type NoteSearchHitPayload = {
  id: string;
  title: string;
  summary?: string;
};

/** One category of `notebook_list`. */
export type NotebookPayload = {
  id: string;
  name: string;
  description?: string;
};
