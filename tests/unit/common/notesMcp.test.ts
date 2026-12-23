import { describe, expect, it } from 'vitest';

import { findNotesServer, NOTES_MCP_SERVER_NAME, resolveNotesServerToAttach } from '@/common/chat/notesMcp';

type Server = { id: string; name: string; builtin?: boolean; enabled?: boolean };

const notesServer: Server = { id: 'mcp_notes_1', name: NOTES_MCP_SERVER_NAME, builtin: true, enabled: true };
const askUserServer: Server = { id: 'mcp_ask_1', name: 'badouwork-ask-user', builtin: true };
const userServer: Server = { id: 'mcp_user_1', name: 'my-server' };

describe('findNotesServer', () => {
  it('finds the notes server by name, not by id', () => {
    expect(findNotesServer([askUserServer, notesServer])).toBe(notesServer);
  });

  it('matches the name case-insensitively', () => {
    const upper: Server = { id: 'x', name: 'BADOUWORK-NOTES' };
    expect(findNotesServer([upper])).toBe(upper);
  });

  it('returns undefined when the server is not registered', () => {
    expect(findNotesServer([askUserServer, userServer])).toBeUndefined();
    expect(findNotesServer([])).toBeUndefined();
    expect(findNotesServer(undefined)).toBeUndefined();
  });
});

describe('resolveNotesServerToAttach', () => {
  it('asks for the server when it is registered but not selected yet', () => {
    expect(resolveNotesServerToAttach([notesServer], [])).toBe(notesServer);
  });

  it('leaves an already selected server alone', () => {
    expect(resolveNotesServerToAttach([notesServer], ['mcp_notes_1'])).toBeUndefined();
  });

  it('has nothing to attach when the server is not registered', () => {
    expect(resolveNotesServerToAttach([askUserServer], [])).toBeUndefined();
  });

  it('respects a server the user switched off in Settings', () => {
    const disabled: Server = { ...notesServer, enabled: false };

    expect(resolveNotesServerToAttach([disabled], [])).toBeUndefined();
  });
});
