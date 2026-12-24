/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in MCP server that gives an agent read/write access to the user's notes.
 *
 * Runs as a standalone stdio process spawned by the MCP client (aioncore).
 * The note data lives in the backend, so every call goes through the local
 * notes bridge (see `notesBridge.ts`) — the server itself knows nothing about
 * ports or tokens beyond what it reads from its environment.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { NOTES_MCP_SERVER_NAME } from '@/common/chat/notesMcp';
import * as notesApi from './notesApi';
import {
  NOTEBOOK_LIST_DESCRIPTION,
  NOTEBOOK_LIST_SCHEMA,
  NOTE_CREATE_DESCRIPTION,
  NOTE_CREATE_SCHEMA,
  NOTE_GET_DESCRIPTION,
  NOTE_GET_SCHEMA,
  NOTE_MOVE_DESCRIPTION,
  NOTE_MOVE_SCHEMA,
  NOTE_READ_DESCRIPTION,
  NOTE_READ_SCHEMA,
  NOTE_SEARCH_DESCRIPTION,
  NOTE_SEARCH_SCHEMA,
  NOTE_UPDATE_DESCRIPTION,
  NOTE_UPDATE_SCHEMA,
  buildNoteUpdateParams,
  buildNotesToolError,
  buildNotesToolResult,
  countChars,
} from './notesTool';

const toErrorText = (error: unknown): string => {
  if (error instanceof notesApi.NotesApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
};

async function main() {
  const server = new McpServer({
    name: NOTES_MCP_SERVER_NAME,
    version: '1.0.0',
  });

  server.tool('note_get', NOTE_GET_DESCRIPTION, NOTE_GET_SCHEMA, async ({ note_id }) => {
    try {
      const [note, raw] = await Promise.all([notesApi.getNote(note_id), notesApi.getNoteRaw(note_id)]);
      const content = typeof raw === 'string' ? raw : '';
      return buildNotesToolResult({
        id: note.id,
        title: note.title,
        summary: note.summary ?? undefined,
        tags: note.tags ?? [],
        notebook_id: note.notebook_id ?? undefined,
        total_chars: countChars(content),
        content,
      });
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  server.tool('note_read', NOTE_READ_DESCRIPTION, NOTE_READ_SCHEMA, async ({ note_id, offset, length }) => {
    try {
      const page = await notesApi.getNoteContent(note_id, offset ?? 0, length);
      return buildNotesToolResult({
        id: page.id,
        title: page.title,
        offset: page.offset,
        length: page.length,
        total_chars: page.total_chars,
        has_more: page.has_more,
        content: page.content,
      });
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  server.tool('note_search', NOTE_SEARCH_DESCRIPTION, NOTE_SEARCH_SCHEMA, async ({ keyword, limit }) => {
    try {
      const hits = await notesApi.searchNotes(keyword, limit);
      return buildNotesToolResult(
        hits.map((hit) => ({
          id: hit.id,
          title: hit.title,
          summary: hit.summary ?? undefined,
        }))
      );
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  server.tool(
    'note_create',
    NOTE_CREATE_DESCRIPTION,
    NOTE_CREATE_SCHEMA,
    async ({ title, content, notebook_id, tags, summary }) => {
      try {
        const note = await notesApi.createNote({
          title,
          content,
          notebook_id: notebook_id ?? undefined,
          tags: tags ?? undefined,
          summary: summary ?? undefined,
        });
        return buildNotesToolResult({
          id: note.id,
          title: note.title,
          notebook_id: note.notebook_id ?? undefined,
        });
      } catch (error) {
        return buildNotesToolError(toErrorText(error));
      }
    }
  );

  server.tool('notebook_list', NOTEBOOK_LIST_DESCRIPTION, NOTEBOOK_LIST_SCHEMA, async () => {
    try {
      const notebooks = await notesApi.listNotebooks();
      return buildNotesToolResult(
        notebooks.map((notebook) => ({
          id: notebook.id,
          name: notebook.name,
          description: notebook.description ?? undefined,
        }))
      );
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  server.tool('note_move', NOTE_MOVE_DESCRIPTION, NOTE_MOVE_SCHEMA, async ({ note_id, notebook_id }) => {
    try {
      const note = await notesApi.updateNote(note_id, { notebook_id });
      return buildNotesToolResult({
        id: note.id,
        title: note.title,
        notebook_id: note.notebook_id ?? undefined,
      });
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  /*
   * Rewrite an existing note.
   *
   * This is the write path the agent was missing: without it, "补写一下这篇
   * 笔记" could only be answered with a new note (note_create) — the original
   * stayed as it was.
   */
  server.tool('note_update', NOTE_UPDATE_DESCRIPTION, NOTE_UPDATE_SCHEMA, async ({ note_id, title, content, tags }) => {
    try {
      /*
       * Only the fields the model actually passed travel to the backend — an
       * absent field must stay absent, or the PUT reads as "clear it".
       */
      const update = buildNoteUpdateParams({ title, content, tags });
      if (!update) {
        return buildNotesToolError('Nothing to update — pass content, title or tags.');
      }

      const note = await notesApi.updateNote(note_id, update.params);
      return buildNotesToolResult({
        id: note.id,
        title: note.title,
        notebook_id: note.notebook_id ?? undefined,
        tags: note.tags ?? [],
        changed_fields: update.changedFields,
      });
    } catch (error) {
      return buildNotesToolError(toErrorText(error));
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  // stdout 是协议通道，任何附加输出都会破坏握手 —— 诊断只能走 stderr。
  // stdout is the protocol channel; anything extra breaks the handshake.
  console.error('[NotesMCP] Fatal error:', error);
  process.exit(1);
});
