/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Client for the note APIs, spoken over the local notes bridge.
 *
 * The bridge runs in the Electron main process and forwards to the backend.
 * The MCP server cannot talk to the backend directly: the backend listens on
 * an ephemeral port that is only known after the app starts, and that port
 * moves whenever the backend restarts (an account switch). The bridge owns
 * that indirection — it resolves the current backend port per request — so
 * this client only needs the bridge address, which arrives through process
 * inheritance.
 */

import { NOTES_BRIDGE_TOKEN_ENV, NOTES_BRIDGE_URL_ENV } from '@/common/chat/notesMcp';

/** The note metadata the backend returns for a single note. */
export type NoteDto = {
  id: string;
  title: string;
  notebook_id?: string | null;
  summary?: string | null;
  tags: string[];
  star: boolean;
};

/** One search hit as returned by `GET /api/notes/search`. */
export type NoteSearchHitDto = {
  id: string;
  title: string;
  summary?: string | null;
};

/** A category (notebook) as returned by `GET /api/notebooks`. */
export type NotebookDto = {
  id: string;
  name: string;
  description?: string | null;
};

/** One page of a note body as returned by `GET /api/notes/{id}/content`. */
export type NoteContentPageDto = {
  id: string;
  title: string;
  offset: number;
  length: number;
  total_chars: number;
  has_more: boolean;
  content: string;
};

/** A failure the agent can read and recover from. */
export class NotesApiError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'NotesApiError';
  }
}

const bridgeBase = (): string => {
  const url = process.env[NOTES_BRIDGE_URL_ENV]?.trim();
  if (!url) {
    throw new NotesApiError(
      `The notes bridge address is missing (${NOTES_BRIDGE_URL_ENV}). The notes tools need the BadouWork app to be running.`
    );
  }
  return url.replace(/\/+$/, '');
};

const bridgeToken = (): string => {
  const token = process.env[NOTES_BRIDGE_TOKEN_ENV]?.trim();
  if (!token) {
    throw new NotesApiError(
      `The notes bridge token is missing (${NOTES_BRIDGE_TOKEN_ENV}). The notes tools need the BadouWork app to be running.`
    );
  }
  return token;
};

type ApiEnvelope<T> = {
  success?: boolean;
  data?: T;
  error?: string;
  message?: string;
};

/** Read a response body as text and unwrap the `{ success, data }` envelope. */
async function readEnvelope(response: Response): Promise<ApiEnvelope<unknown> | undefined> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as ApiEnvelope<unknown>;
  } catch {
    return undefined;
  }
}

/** Call the backend through the bridge and unwrap the `{ success, data }` envelope. */
async function request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const url = `${bridgeBase()}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-aionui-notes-token': bridgeToken(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new NotesApiError(`Could not reach the notes bridge at ${url}: ${(error as Error).message}`);
  }

  const payload = await readEnvelope(response);

  if (!response.ok) {
    const message = payload?.error || payload?.message || `HTTP ${response.status}`;
    throw new NotesApiError(message, response.status);
  }

  // The backend wraps successful payloads in `{ success, data }`.
  return (payload?.data ?? (payload as unknown as T)) as T;
}

/**
 * Call the backend through the bridge and return the body as plain text.
 *
 * The raw-note endpoint answers `text/plain`, not JSON — parsing it as JSON
 * would throw the body away.
 */
async function requestText(path: string): Promise<string> {
  const url = `${bridgeBase()}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { 'x-aionui-notes-token': bridgeToken() },
    });
  } catch (error) {
    throw new NotesApiError(`Could not reach the notes bridge at ${url}: ${(error as Error).message}`);
  }

  const text = await response.text();
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const payload = JSON.parse(text) as ApiEnvelope<unknown>;
      message = payload?.error || payload?.message || message;
    } catch {
      // Keep the status-code message.
    }
    throw new NotesApiError(message, response.status);
  }
  return text;
}

/** Search the user's notes. */
export async function searchNotes(keyword: string, limit?: number): Promise<NoteSearchHitDto[]> {
  const query = new URLSearchParams({ q: keyword });
  if (limit !== undefined) query.set('limit', String(limit));
  const data = await request<{ hits: NoteSearchHitDto[] }>('GET', `/api/notes/search?${query.toString()}`);
  return data?.hits ?? [];
}

/** Read a note's metadata. */
export async function getNote(noteId: string): Promise<NoteDto> {
  return request<NoteDto>('GET', `/api/notes/${encodeURIComponent(noteId)}`);
}

/** Read the full Markdown body of a note. */
export async function getNoteRaw(noteId: string): Promise<string> {
  return requestText(`/api/notes/${encodeURIComponent(noteId)}/raw`);
}

/** Read one page of a note's Markdown body. */
export async function getNoteContent(noteId: string, offset: number, length?: number): Promise<NoteContentPageDto> {
  const query = new URLSearchParams({ offset: String(offset) });
  if (length !== undefined) query.set('length', String(length));
  return request<NoteContentPageDto>('GET', `/api/notes/${encodeURIComponent(noteId)}/content?${query.toString()}`);
}

/** Create a note. */
export async function createNote(params: {
  title: string;
  content: string;
  notebook_id?: string;
  tags?: string[];
  summary?: string;
}): Promise<NoteDto> {
  return request<NoteDto>('POST', '/api/notes', params);
}

/**
 * Update a note.
 *
 * The backend's `PUT /api/notes/{id}` is a partial update — only the fields
 * present in the body change, so a caller that sends just `content` keeps the
 * title, the tags and the category.
 *
 * `content` replaces the whole body (the endpoint has no patch semantics).
 */
export async function updateNote(
  noteId: string,
  params: { notebook_id?: string | null; title?: string; content?: string; tags?: string[] }
): Promise<NoteDto> {
  return request<NoteDto>('PUT', `/api/notes/${encodeURIComponent(noteId)}`, params);
}

/** List the user's categories (notebooks). */
export async function listNotebooks(): Promise<NotebookDto[]> {
  const data = await request<{ notebooks: NotebookDto[] }>('GET', '/api/notebooks');
  return data?.notebooks ?? [];
}
