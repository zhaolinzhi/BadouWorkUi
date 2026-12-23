import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NOTES_BRIDGE_TOKEN_ENV, NOTES_BRIDGE_URL_ENV } from '@/common/chat/notesMcp';
import { createNote, getNote, getNoteRaw, listNotebooks, searchNotes } from '@/process/resources/builtinMcp/notesApi';

type Handler = (
  url: URL,
  body: string,
  headers: Record<string, string | string[] | undefined>
) => { status: number; contentType: string; body: string };

let server: Server;
let bridgePort: number;
let handler: Handler;

const startFakeBridge = async (): Promise<void> => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const result = handler(url, Buffer.concat(chunks).toString('utf8'), req.headers);
      res.writeHead(result.status, { 'Content-Type': result.contentType });
      res.end(result.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  bridgePort = address && typeof address === 'object' ? address.port : 0;
  process.env[NOTES_BRIDGE_URL_ENV] = `http://127.0.0.1:${bridgePort}`;
  process.env[NOTES_BRIDGE_TOKEN_ENV] = 'test-token';
};

describe('notes api client', () => {
  beforeEach(startFakeBridge);

  afterEach(async () => {
    delete process.env[NOTES_BRIDGE_URL_ENV];
    delete process.env[NOTES_BRIDGE_TOKEN_ENV];
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('unwraps the { success, data } envelope', async () => {
    handler = () => ({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { hits: [{ id: 'nt_1', title: 'Tokyo', summary: null }] } }),
    });

    await expect(searchNotes('Tokyo')).resolves.toEqual([{ id: 'nt_1', title: 'Tokyo', summary: null }]);
  });

  it('reads the raw note body as plain text', async () => {
    handler = () => ({ status: 200, contentType: 'text/plain; charset=utf-8', body: '# 标题\n\n正文' });

    // The raw endpoint is not JSON — the body must survive as text.
    await expect(getNoteRaw('nt_1')).resolves.toBe('# 标题\n\n正文');
  });

  it('passes the search keyword and limit through', async () => {
    let seen = '';
    handler = (url) => {
      seen = url.search;
      return {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { hits: [] } }),
      };
    };

    await searchNotes('量子 纠缠', 5);

    expect(seen).toContain('q=');
    expect(seen).toContain('limit=5');
  });

  it('reports the backend error message', async () => {
    handler = () => ({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, error: 'note not found', code: 'NOT_FOUND' }),
    });

    await expect(getNote('nt_missing')).rejects.toThrow('note not found');
  });

  it('reports a missing bridge address instead of guessing one', async () => {
    delete process.env[NOTES_BRIDGE_URL_ENV];
    handler = () => ({ status: 200, contentType: 'application/json', body: '{}' });

    await expect(listNotebooks()).rejects.toThrow(NOTES_BRIDGE_URL_ENV);
  });

  it('sends the token and the create body', async () => {
    let seenToken: string | undefined;
    let seenBody = '';
    handler = (_url, body, headers) => {
      seenBody = body;
      seenToken = headers['x-aionui-notes-token'] as string | undefined;
      return {
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { id: 'nt_new' } }),
      };
    };

    const note = await createNote({ title: 'Tokyo', content: 'body' });

    expect(note.id).toBe('nt_new');
    expect(JSON.parse(seenBody)).toEqual({ title: 'Tokyo', content: 'body' });
    expect(seenToken).toBe('test-token');
  });
});
