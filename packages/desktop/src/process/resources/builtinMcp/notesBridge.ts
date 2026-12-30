/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 单目标笔记通道：把 Agent 对笔记的读写请求转发给本地后端。
 *
 * 为什么要有这一层：笔记数据在后端（SQLite + 工作区里的 Markdown），而 MCP
 * 进程是被 agent CLI 拉起的**另一个进程** —— 它既不知道后端的端口，也没有后端的
 * 登录态。后端监听的是临时端口，账号切换后还会再变一次，所以这个地址不能写死在
 * MCP 注册行里（那行是在 bridge 起来之前写的）。
 *
 * 于是让主进程做这个中转：bridge 自己的端口在启动时就定下来了，口令和地址通过
 * `process.env` 顺着进程继承链（主进程 → aioncore → agent CLI → MCP 进程）传过去；
 * 每次请求再由 bridge 现取后端端口 —— 端口变了也不会失联。
 *
 * Single-target notes bridge: forwards an agent's note reads and writes to the
 * local backend.
 *
 * Why the indirection exists: the note data lives in the backend, but the MCP
 * process is a separate process that knows neither the backend's ephemeral port
 * nor its login state. The bridge owns that indirection — its own port is fixed
 * at startup and travels by process inheritance, while the backend port behind
 * it is resolved per request, so a backend restart (an account switch) never
 * leaves the tools pointing at a dead address.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

const HOST = '127.0.0.1';

/** Header carrying the bridge token. */
const TOKEN_HEADER = 'x-aionui-notes-token';

/** Only the note APIs are reachable through the bridge. */
const ALLOWED_PATH_PREFIXES = ['/api/notes', '/api/notebooks'] as const;

const ALLOWED_METHODS = ['GET', 'POST', 'PUT'] as const;

export type NotesBridgeHandle = {
  port: number;
  token: string;
  close: () => Promise<void>;
};

/**
 * 当前后端的地址。
 *
 * 每次请求现取：后端端口是临时端口，账号切换会重启后端并换端口。主进程里的
 * `globalThis.__backendPort` 由 `publishBackendPort` 实时更新。
 *
 * Resolved per request — the backend port moves when the account switches.
 */
const resolveBackendBase = (): string | null => {
  const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
  if (!port || port <= 0) return null;
  return `http://127.0.0.1:${port}`;
};

const writeJson = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=UTF-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
};

const readBody = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  }
  return Buffer.concat(chunks);
};

const isAllowedPath = (pathname: string): boolean =>
  ALLOWED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));

const handleRequest = async (req: IncomingMessage, res: ServerResponse, token: string): Promise<void> => {
  const method = (req.method ?? 'GET').toUpperCase();
  if (!ALLOWED_METHODS.includes(method as (typeof ALLOWED_METHODS)[number])) {
    writeJson(res, 405, { success: false, error: `method ${method} is not allowed` });
    return;
  }

  const provided = req.headers[TOKEN_HEADER];
  const providedToken = Array.isArray(provided) ? provided[0] : provided;
  if (providedToken !== token) {
    writeJson(res, 403, { success: false, error: 'invalid notes bridge token' });
    return;
  }

  const url = new URL(req.url ?? '/', `http://${HOST}`);
  if (!isAllowedPath(url.pathname)) {
    writeJson(res, 404, { success: false, error: 'path is not reachable through the notes bridge' });
    return;
  }

  const base = resolveBackendBase();
  if (!base) {
    writeJson(res, 503, { success: false, error: 'the backend is not running yet' });
    return;
  }

  const body = method === 'GET' ? undefined : await readBody(req);

  let response: Response;
  try {
    response = await fetch(`${base}${url.pathname}${url.search}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      // 请求体只有 JSON（笔记 API 不收二进制），转成字符串最省事，也不用跟
      // fetch 的 BodyInit 类型较劲。
      // The note APIs only take JSON bodies, so a string is enough.
      body: body && body.length > 0 ? body.toString('utf8') : undefined,
    });
  } catch (error) {
    writeJson(res, 502, { success: false, error: `could not reach the backend: ${(error as Error).message}` });
    return;
  }

  const text = await response.text();
  res.writeHead(response.status, {
    'Content-Type': response.headers.get('Content-Type') ?? 'application/json; charset=UTF-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
};

/**
 * 启动通道。
 *
 * 口令的作用是**阻止盲连**（不知道端口、没读过口令的连接一律 403），不是身份证明 ——
 * 对本机进程而言，真实屏障只有「listen(0) 随机分配的临时端口」这一层。这与
 * `cdpBridge.ts` 的威胁模型是同一级别，不引入新的信任假设。
 *
 * The token prevents blind connections; it is not proof of identity. Against
 * local processes the only real barrier is the ephemeral, OS-assigned port.
 */
export const startNotesBridge = async (): Promise<NotesBridgeHandle> => {
  const token = randomBytes(24).toString('hex');
  const httpServer: Server = createServer((req, res) => {
    void handleRequest(req, res, token).catch((error) => {
      writeJson(res, 500, { success: false, error: (error as Error).message });
    });
  });

  const port = await new Promise<number>((resolve, reject) => {
    httpServer.once('error', reject);
    // 端口 0 = 让系统分配空闲端口，避免和别的服务撞。
    // Port 0 lets the OS pick a free port so we cannot collide with another service.
    httpServer.listen(0, HOST, () => {
      const address = httpServer.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('Could not determine the notes bridge port'));
    });
  });

  return {
    port,
    token,
    close: async () => {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
};
