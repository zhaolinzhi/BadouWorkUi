import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { startNotesBridge, type NotesBridgeHandle } from '@/process/resources/builtinMcp/notesBridge';

/** A fake backend — the bridge forwards to whatever port it finds in the env. */
const startFakeBackend = async (): Promise<{
  server: Server;
  port: number;
  requests: Array<{ method: string; url: string; body: string }>;
}> => {
  const requests: Array<{ method: string; url: string; body: string }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=UTF-8' });
      res.end(JSON.stringify({ success: true, data: { ok: true } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  return { server, port, requests };
};

/**
 * Set (or clear) the backend port the main process publishes.
 *
 * Indexed by string on purpose: the property name starts and ends with
 * underscores, which the lint rules flag on a direct member write.
 */
const setBackendPort = (port: number | undefined): void => {
  const target = globalThis as unknown as Record<string, unknown>;
  if (port === undefined) {
    delete target['__backendPort'];
    return;
  }
  target['__backendPort'] = port;
};

describe('notes bridge', () => {
  let bridge: NotesBridgeHandle;
  let backend: Awaited<ReturnType<typeof startFakeBackend>>;

  const call = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`http://127.0.0.1:${bridge.port}${path}`, {
      ...init,
      headers: { 'x-aionui-notes-token': bridge.token, ...init.headers },
    });

  beforeEach(async () => {
    backend = await startFakeBackend();
    setBackendPort(backend.port);
    bridge = await startNotesBridge();
  });

  afterEach(async () => {
    await bridge.close();
    await new Promise<void>((resolve) => backend.server.close(() => resolve()));
    setBackendPort(undefined);
  });

  it('forwards a note request to the backend', async () => {
    const response = await call('/api/notes/search?q=todo');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, data: { ok: true } });
    expect(backend.requests).toEqual([{ method: 'GET', url: '/api/notes/search?q=todo', body: '' }]);
  });

  it('forwards the request body on a write', async () => {
    const response = await call('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tokyo' }),
    });

    expect(response.status).toBe(200);
    expect(backend.requests[0].method).toBe('POST');
    expect(backend.requests[0].body).toBe(JSON.stringify({ title: 'Tokyo' }));
  });

  it('rejects a request without the token', async () => {
    const response = await fetch(`http://127.0.0.1:${bridge.port}/api/notes`);

    expect(response.status).toBe(403);
    expect(backend.requests).toHaveLength(0);
  });

  it('rejects a request with the wrong token', async () => {
    const response = await fetch(`http://127.0.0.1:${bridge.port}/api/notes`, {
      headers: { 'x-aionui-notes-token': 'not-the-token' },
    });

    expect(response.status).toBe(403);
    expect(backend.requests).toHaveLength(0);
  });

  it('refuses to proxy paths outside the note APIs', async () => {
    const response = await call('/api/conversations');

    expect(response.status).toBe(404);
    expect(backend.requests).toHaveLength(0);
  });

  it('refuses a method it does not forward', async () => {
    const response = await call('/api/notes', { method: 'DELETE' });

    expect(response.status).toBe(405);
    expect(backend.requests).toHaveLength(0);
  });

  it('reports that the backend is not running instead of forwarding', async () => {
    setBackendPort(undefined);

    const response = await call('/api/notes');

    expect(response.status).toBe(503);
    expect(backend.requests).toHaveLength(0);
  });

  it('picks up a backend port that changed after the bridge started', async () => {
    // An account switch restarts the backend on another port. The bridge
    // resolves the port per request, so the tools keep working.
    const other = await startFakeBackend();
    setBackendPort(other.port);

    try {
      const response = await call('/api/notes');
      expect(response.status).toBe(200);
      expect(other.requests).toHaveLength(1);
      expect(backend.requests).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve) => other.server.close(() => resolve()));
    }
  });
});
