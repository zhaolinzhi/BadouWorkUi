/**
 * HTTP/WS bridge factory — drop-in replacement for bridge.buildProvider / bridge.buildEmitter
 * that routes calls to aioncore via REST API and WebSocket.
 *
 * Exported helpers produce objects with the same shape as the local IPC bridge,
 * so existing renderer code works without changes.
 */

import { bridge } from '@/common/platform/bridge';
import { ACCOUNT_PORT_CHANGED_EVENT } from './constant';

// ---------------------------------------------------------------------------
// Base URL
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __backendPort?: number;
  }
}

/**
 * The backend port this context talks to.
 *
 * The renderer cannot write to `window.__backendPort`: the preload installs it
 * with `contextBridge.exposeInMainWorld`, which copies primitives across the
 * context isolation boundary as a frozen, read-only property. Assigning to it
 * throws in a module (strict mode), so the port could never follow a backend
 * restart. This module keeps its own mutable copy instead.
 */
let currentBackendPort = 0;

/**
 * Whether this context was created by the Electron preload.
 *
 * The preload always injects `__backendPort`, so the property's *presence* —
 * not its value — is what distinguishes a desktop renderer from a genuine
 * WebUI browser session. A desktop renderer that booted before the backend
 * reported its port carries `__backendPort === 0`, which is falsy and would
 * otherwise be read as "no preload, therefore a browser" and route every
 * request same-origin.
 *
 * A real browser session has no preload at all, so the property is absent.
 */
function hasDesktopPreload(): boolean {
  if (typeof window === 'undefined') return false;
  return '__backendPort' in window;
}

/**
 * Point this context at a different backend port.
 *
 * Called when the backend is restarted against another account's data
 * directory, which moves it to a new port.
 */
export function setBackendPort(port: number): void {
  if (!Number.isFinite(port) || port <= 0) return;
  currentBackendPort = port;
}

/**
 * Follow the port the main process publishes.
 *
 * The backend listens on an ephemeral port, so a restart moves it. The main
 * process publishes the new port on `account:port-changed`; the renderer's
 * `window.__backendPort` cannot carry it (contextBridge freezes it), so the
 * bridge keeps its own copy and this subscription keeps it current.
 *
 * @returns A function that stops the subscription.
 */
export function subscribeToBackendPortChanges(): () => void {
  return bridge.on(ACCOUNT_PORT_CHANGED_EVENT, (payload: unknown) => {
    const port = (payload as { backendPort?: unknown } | undefined)?.backendPort;
    if (typeof port !== 'number') return;
    setBackendPort(port);
  });
}

/** Reset the tracked port. Test-only. */
export function __resetBackendPortForTests(): void {
  currentBackendPort = 0;
}

/**
 * Resolve the backend port, honoring both renderer and main-process contexts.
 *
 * - Renderer (Electron): the preload injects `window.__backendPort` before the
 *   first HTTP call; a later `setBackendPort` overrides it when the backend
 *   moves to another port. When the window is created before the backend
 *   reports its port, the injected value is `0` and the `13400` fallback
 *   applies until `setBackendPort` lands — the request fails fast with
 *   ECONNREFUSED rather than being misrouted to the page origin.
 * - Renderer (WebUI browser): no preload, so `window.__backendPort` is missing.
 *   Requests must go to the same origin that served the page; web-host's
 *   static-server reverse-proxies `/api/*` and upgrades `/ws` to the backend
 *   port. See getBaseUrl / getWsUrl below for the WebUI branch.
 * - Main process: `window` is undefined. `src/index.ts` writes the port to
 *   `globalThis.__backendPort` immediately after `backendManager.start()`
 *   resolves, so any main-process ipcBridge caller (e.g. the one-shot
 *   assistant migration hook) hits the correct port.
 * - Fallback `13400` only applies when neither is initialized — the request
 *   will still fail cleanly with ECONNREFUSED rather than masking the bug.
 */
export function getBackendPort(): number {
  if (currentBackendPort > 0) return currentBackendPort;
  if (typeof window !== 'undefined' && (window as Window).__backendPort) {
    return (window as Window).__backendPort as number;
  }
  const g = globalThis as typeof globalThis & { __backendPort?: number };
  // `||` not `??`: the preload injects `0` when the backend has not reported
  // its port yet, and a nullish check would happily return `0` — turning the
  // base URL into `http://127.0.0.1:0` instead of the documented fallback.
  return g.__backendPort || 13400;
}

/**
 * WebUI (browser) mode: no Electron preload, so `window.__backendPort` is not
 * injected. Use same-origin URLs; web-host's static-server handles the reverse
 * proxy / WS upgrade to the backend.
 *
 * A desktop renderer that has not been told the port yet must NOT land here.
 * The preload always injects the property — as `0` when the backend has not
 * reported its port — so `hasDesktopPreload()` is the discriminator. Reading
 * only the value used to treat that startup window as "a browser", which sent
 * every request to the page's own origin instead of aioncore.
 */
export function isWebUiBrowserMode(): boolean {
  if (currentBackendPort > 0) return false;
  if (hasDesktopPreload()) return false;
  return typeof window !== 'undefined' && typeof document !== 'undefined' && !(window as Window).__backendPort;
}

export function getBaseUrl(): string {
  if (isWebUiBrowserMode()) {
    // Same-origin: calls like fetch(`${baseUrl}/api/foo`) resolve to `/api/foo`
    // on whatever host the page was served from.
    return '';
  }
  return `http://127.0.0.1:${getBackendPort()}`;
}

function getWsUrl(): string {
  if (isWebUiBrowserMode()) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  return `ws://127.0.0.1:${getBackendPort()}/ws`;
}

// ---------------------------------------------------------------------------
// Structured backend error
// ---------------------------------------------------------------------------

/**
 * Error thrown by `httpRequest` when the backend returns a non-2xx response.
 * Carries the structured error envelope (`success: false, error, code`) so
 * callers can branch on `code` without parsing the stringified message.
 *
 * @example
 *   try { await ipcBridge.conversation.sendMessage.invoke(...); }
 *   catch (e) {
 *     if (isBackendHttpError(e) && e.code === 'CONVERSATION_ARCHIVED') { ... }
 *   }
 */
export class BackendHttpError extends Error {
  readonly status: number;
  /** Machine-readable error code from the backend `ErrorResponse.code`, or `''` when parse failed. */
  readonly code: string;
  /** Backend-provided human message from `ErrorResponse.error`, or the raw body when parse failed. */
  readonly backendMessage: string;
  /** Structured backend metadata from `ErrorResponse.details`, when present. */
  readonly details: unknown;
  /** Raw parsed body (object on JSON response, string on text/non-JSON). */
  readonly body: unknown;

  constructor(params: { method: string; path: string; status: number; body: unknown }) {
    const { method, path, status, body } = params;
    let code = '';
    let backendMessage = '';
    let details: unknown;
    if (body && typeof body === 'object') {
      const b = body as { code?: unknown; error?: unknown; details?: unknown };
      if (typeof b.code === 'string') code = b.code;
      if (typeof b.error === 'string') backendMessage = b.error;
      details = b.details;
    } else if (typeof body === 'string') {
      backendMessage = body;
    }
    super(`Backend ${method} ${path} failed (${status}): ${JSON.stringify(body)}`);
    this.name = 'BackendHttpError';
    this.status = status;
    this.code = code;
    this.backendMessage = backendMessage;
    this.details = details;
    this.body = body;
  }
}

export function isBackendHttpError(error: unknown): error is BackendHttpError {
  // Prefer instanceof — fast path in production/bundled contexts.
  if (error instanceof BackendHttpError) return true;
  // Fallback: vite-dev HMR can split the module across chunks, breaking
  // instanceof. Detect by duck-typing on the shape produced by our
  // constructor.
  if (
    error &&
    typeof error === 'object' &&
    'name' in error &&
    (error as { name: unknown }).name === 'BackendHttpError' &&
    'status' in error &&
    typeof (error as { status: unknown }).status === 'number' &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
  ) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// HTTP request helper
// ---------------------------------------------------------------------------

/**
 * Per-request overrides for `httpRequest`.
 *
 * `silentStatuses` lets known-soft failures (e.g. a runtime-scoped lookup
 * returning 404 before the agent has attached) skip the noisy `console.error`
 * and the Sentry breadcrumb that comes with it. The error is still thrown so
 * the caller's existing try/catch keeps working.
 */
export type HttpRequestOptions = {
  silentStatuses?: number[];
  /** Extra request headers merged on top of the default `Content-Type`. */
  headers?: Record<string, string>;
  /** Return the raw text body as-is (for text/plain endpoints such as note raw). */
  textResponse?: boolean;
  /**
   * Send the body as `multipart/form-data` instead of JSON.
   *
   * The browser owns the multipart boundary — it appends `; boundary=…` to
   * the `Content-Type` it derives from the `FormData` instance. Never set
   * `Content-Type` by hand alongside this option: a header without the
   * boundary makes the server's multipart parser reject the body.
   */
  formData?: FormData;
};

const SENSITIVE_LOG_KEY_PATTERN = /api[_-]?key|authorization|auth[_-]?token|access[_-]?token|refresh[_-]?token|secret/i;

function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, depth + 1));
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      SENSITIVE_LOG_KEY_PATTERN.test(key) ? '[REDACTED]' : redactForLog(entry, depth + 1),
    ])
  );
}

export async function httpRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: HttpRequestOptions
): Promise<T> {
  const url = `${getBaseUrl()}${path}`;
  const headers: Record<string, string> = {};
  const formData = options?.formData;

  if (body !== undefined && !formData) {
    headers['Content-Type'] = 'application/json';
  }

  if (options?.headers) {
    Object.assign(headers, options.headers);
  }

  // Perf instrumentation: segment the fetch call so a slow `conversation.get`
  // can be split into pre-fetch (renderer/queueing) vs in-flight (HTTP+server).
  // Goes through the main-process console (which writes the daily log via
  // electron-log) so we capture both sides without depending on the renderer
  // perf module from this common package.
  const startedAt = performance.now();
  const safePath = path.replace(/\?.*$/, '');

  console.debug(
    `[httpBridge] ${method} ${path}`,
    formData
      ? '(multipart/form-data)'
      : body !== undefined
        ? JSON.stringify(redactForLog(body)).slice(0, 500)
        : '(no body)'
  );

  const response = await fetch(url, {
    method,
    headers,
    body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const fetchEndedAt = performance.now();
  console.debug(
    `[httpBridge-perf] ${method} ${safePath} → ${response.status} fetchMs=${(fetchEndedAt - startedAt).toFixed(2)}`
  );

  if (!response.ok) {
    // Response body can only be consumed once — read as text, then try JSON
    const rawText = await response.text().catch(() => '');
    let errorBody: unknown;
    try {
      errorBody = JSON.parse(rawText);
    } catch {
      errorBody = rawText;
    }
    if (options?.silentStatuses?.includes(response.status)) {
      console.debug(`[httpBridge] ${method} ${path} → ${response.status} (silenced)`, errorBody);
    } else {
      console.error(`[httpBridge] ${method} ${path} → ${response.status}`, errorBody);
    }
    throw new BackendHttpError({ method, path, status: response.status, body: errorBody });
  }

  console.debug(`[httpBridge] ${method} ${path} → ${response.status} OK`);

  if (options?.textResponse) {
    return (await response.text()) as T;
  }

  const contentType = response.headers.get('Content-Type');
  if (!contentType?.includes('application/json')) {
    return undefined as T;
  }

  const json = await response.json();
  // Backend wraps in { success, data, ... } — unwrap when present
  if (json && typeof json === 'object' && 'data' in json) {
    return json.data as T;
  }
  return json as T;
}

// ---------------------------------------------------------------------------
// Provider factories (same shape as bridge.buildProvider)
// ---------------------------------------------------------------------------

type ProviderLike<Data, Params> = {
  provider: (handler: (params: Params) => Promise<Data>) => void;
  invoke: Params extends undefined ? () => Promise<Data> : (params: Params) => Promise<Data>;
};

export function withResponseMap<Raw, Mapped, Params>(
  inner: ProviderLike<Raw, Params>,
  map: (data: Raw) => Mapped
): ProviderLike<Mapped, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const raw = await (inner.invoke as (p?: Params) => Promise<Raw>)(params);
      return map(raw);
    }) as ProviderLike<Mapped, Params>['invoke'],
  };
}

export function httpGet<Data, Params = undefined>(
  path: string | ((params: Params) => string),
  options?: HttpRequestOptions
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params!) : path;
      return httpRequest<Data>('GET', resolvedPath, undefined, options);
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

export function httpPost<Data, Params = undefined>(
  path: string | ((params: Params) => string),
  mapBody?: (params: Params) => unknown
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params!) : path;
      const body = mapBody ? mapBody(params!) : params;
      return httpRequest<Data>('POST', resolvedPath, body);
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

export function httpPut<Data, Params = undefined>(
  path: string | ((params: Params) => string),
  mapBody?: (params: Params) => unknown,
  mapHeaders?: (params: Params) => Record<string, string> | undefined
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params!) : path;
      const body = mapBody ? mapBody(params!) : params;
      const headers = mapHeaders ? mapHeaders(params!) : undefined;
      return httpRequest<Data>('PUT', resolvedPath, body, headers ? { headers } : undefined);
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

export function httpPatch<Data, Params = undefined>(
  path: string | ((params: Params) => string),
  mapBody?: (params: Params) => unknown
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params!) : path;
      const body = mapBody ? mapBody(params!) : params;
      return httpRequest<Data>('PATCH', resolvedPath, body);
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

export function httpDelete<Data, Params = undefined>(
  path: string | ((params: Params) => string)
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params?: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params!) : path;
      return httpRequest<Data>('DELETE', resolvedPath);
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

/**
 * `PUT` with a `multipart/form-data` body.
 *
 * `httpRequest`'s JSON path can't carry binary payloads, so endpoints that
 * take an uploaded file need their own factory. The body builder returns the
 * `FormData` the caller wants sent — field names are the caller's business,
 * so the backend's expectations stay in one place (the bridge entry) rather
 * than spread across call sites.
 */
export function httpPutFormData<Data, Params>(
  path: string | ((params: Params) => string),
  buildBody: (params: Params) => FormData,
  mapHeaders?: (params: Params) => Record<string, string> | undefined
): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (params: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params) : path;
      const headers = mapHeaders ? mapHeaders(params) : undefined;
      return httpRequest<Data>('PUT', resolvedPath, undefined, {
        formData: buildBody(params),
        ...(headers ? { headers } : {}),
      });
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

/**
 * `GET` returning raw bytes as a `Blob`.
 *
 * `httpRequest` parses JSON and returns `undefined` for any other content
 * type, so audio/image endpoints need their own path. The blob keeps the
 * response's `Content-Type`, which is what the caller needs to build an
 * object URL the `<audio>`/`<img>` element accepts.
 */
export function httpGetBlob<Params>(path: string | ((params: Params) => string)): ProviderLike<Blob, Params> {
  return {
    provider: () => {},
    invoke: (async (params: Params) => {
      const resolvedPath = typeof path === 'function' ? path(params) : path;
      const url = `${getBaseUrl()}${resolvedPath}`;
      const response = await fetch(url, { method: 'GET' });

      if (!response.ok) {
        const rawText = await response.text().catch(() => '');
        let errorBody: unknown;
        try {
          errorBody = JSON.parse(rawText);
        } catch {
          errorBody = rawText;
        }
        console.error(`[httpBridge] GET ${resolvedPath} → ${response.status}`, errorBody);
        throw new BackendHttpError({ method: 'GET', path: resolvedPath, status: response.status, body: errorBody });
      }

      const contentType = response.headers.get('Content-Type') || 'application/octet-stream';
      const buffer = await response.arrayBuffer();
      return new Blob([buffer], { type: contentType });
    }) as ProviderLike<Blob, Params>['invoke'],
  };
}

/**
 * Stub provider for features not yet implemented in the backend.
 * Returns a sensible default value and logs a warning.
 */
export function stubProvider<Data, Params = undefined>(name: string, defaultValue: Data): ProviderLike<Data, Params> {
  return {
    provider: () => {},
    invoke: (async (_params?: Params) => {
      console.warn(`[httpBridge] stub: ${name} not yet implemented in backend`);
      return defaultValue;
    }) as ProviderLike<Data, Params>['invoke'],
  };
}

// ---------------------------------------------------------------------------
// WebSocket singleton
// ---------------------------------------------------------------------------

type WsCallback = (data: unknown) => void;
const REALTIME_RECONNECTED_EVENT = 'realtime.reconnected';
const wsListeners = new Map<string, Set<WsCallback>>();
let ws: WebSocket | null = null;
let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let wsReconnectAttempt = 0;
let wsHasOpened = false;
/** Sockets that closed before they ever opened (a failed handshake). */
let wsFailedAttempts = 0;

/**
 * Frames handed to the socket while it was still handshaking.
 *
 * A frame sent during the handshake is not lost — it is delivered the moment
 * the socket opens. Dropping it instead is what made the Project Explorer
 * show empty folders: the very first `fs/subscribe` is always sent while the
 * socket is still CONNECTING, so it was dropped, the store's subscribe
 * promise rejected, and the tree never received a directory listing at all
 * (the folder rows come from the HTTP project detail, so they showed up while
 * their contents did not).
 */
type WsOutboundFrame = { name: string; data: unknown };
const WS_OUTBOUND_QUEUE_LIMIT = 200;
let wsOutboundQueue: WsOutboundFrame[] = [];

function dispatchWsEvent(eventName: string, payload: unknown): void {
  const handlers = wsListeners.get(eventName);
  if (!handlers) return;
  for (const handler of handlers) {
    try {
      handler(payload);
    } catch {
      /* never crash listener */
    }
  }
}

function ensureWs(): void {
  if (typeof window === 'undefined') {
    console.debug('[ensureWs] skipped: no window');
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    console.debug('[ensureWs] skipped: already open/connecting, readyState=', ws.readyState);
    return;
  }

  const url = getWsUrl();
  console.debug('[ensureWs] connecting to', url);
  try {
    ws = new WebSocket(url);
  } catch (e) {
    console.error('[ensureWs] WebSocket constructor threw:', e);
    scheduleWsReconnect();
    return;
  }

  const current = ws;
  let socketOpened = false;

  current.addEventListener('open', () => {
    console.debug('[ensureWs] CONNECTED');
    socketOpened = true;
    // A reconnection: either a socket that had opened before went away, or a
    // previous handshake failed and this is the socket that finally connected.
    // Both cases mean "in-flight requests are gone, re-declare your state".
    const isReconnect = wsHasOpened || wsFailedAttempts > 0;
    wsHasOpened = true;
    wsFailedAttempts = 0;
    wsReconnectAttempt = 0;
    // Hand over the frames that were queued during the handshake before the
    // consumers re-declare their state, so the queue keeps its order.
    flushOutboundQueue(current);
    if (isReconnect) {
      dispatchWsEvent(REALTIME_RECONNECTED_EVENT, { timestamp: Date.now() });
    }
  });

  current.addEventListener('close', (e) => {
    console.debug('[ensureWs] CLOSED code=' + e.code + ' reason=' + e.reason);
    if (ws === current) ws = null;
    if (!socketOpened) wsFailedAttempts += 1;
    // Queued frames died with the socket. Their requests will never be
    // answered, so the consumers have to reject them and re-declare their
    // state — otherwise the caller waits forever on a response that cannot
    // arrive. The rejection itself is NOT done here on close: in-flight
    // requests are rejected and state re-declared when the NEXT socket opens
    // (isReconnect above), which is the first moment re-declared subscriptions
    // can actually be delivered. Broadcasting on close would only trigger a
    // reconcile against a dead socket.
    if (wsOutboundQueue.length > 0) {
      wsOutboundQueue = [];
      dispatchWsEvent(REALTIME_RECONNECTED_EVENT, { timestamp: Date.now() });
    }
    scheduleWsReconnect();
  });

  current.addEventListener('error', (e) => {
    console.error('[ensureWs] ERROR', e);
    current.close();
  });

  current.addEventListener('message', (event: MessageEvent) => {
    try {
      const msg = JSON.parse(event.data as string) as {
        name?: string;
        event?: string;
        data?: unknown;
        payload?: unknown;
      };
      const eventName = msg.name ?? msg.event;
      const payload = msg.data ?? msg.payload;
      console.debug('[WS:msg]', eventName, JSON.stringify(payload).slice(0, 200));
      if (eventName) {
        dispatchWsEvent(eventName, payload);
      }
    } catch {
      // ignore non-JSON
    }
  });
}

/**
 * Drop the current WebSocket so the next `ensureWs()` dials a new port.
 *
 * Used after the backend is restarted for an account switch: the socket
 * points at the old port and would keep failing until the server closed it.
 */
export function resetWsForBackendRestart(): void {
  if (wsReconnectTimer) {
    clearTimeout(wsReconnectTimer);
    wsReconnectTimer = null;
  }
  const current = ws;
  ws = null;
  wsHasOpened = false;
  wsFailedAttempts = 0;
  // The queued frames belong to the old backend; they are re-declared by the
  // consumer on the next connection.
  wsOutboundQueue = [];
  // The connection is gone for good: everything in flight on it will never be
  // answered, so the consumers have to reject those requests and re-declare
  // their state against the new backend.
  dispatchWsEvent(REALTIME_RECONNECTED_EVENT, { timestamp: Date.now() });
  if (current && current.readyState <= WebSocket.OPEN) {
    try {
      current.close();
    } catch (e) {
      console.warn('[ensureWs] failed to close the previous socket:', e);
    }
  }
}

function scheduleWsReconnect(): void {
  if (wsReconnectTimer) return;
  const delay = Math.min(1000 * Math.pow(2, wsReconnectAttempt), 30000);
  wsReconnectAttempt++;
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    ensureWs();
  }, delay);
}

/**
 * Hand the queued frames to a freshly opened socket, in the order they were
 * queued.
 *
 * The queue holds frames that were sent while the socket was still
 * handshaking. They were never lost, so they are delivered here rather than
 * dropped — this is what makes the first `fs/subscribe` (always sent during
 * the handshake) reach the backend.
 */
function flushOutboundQueue(socket: WebSocket): void {
  if (wsOutboundQueue.length === 0) return;
  const queued = wsOutboundQueue;
  wsOutboundQueue = [];
  for (const frame of queued) {
    try {
      socket.send(JSON.stringify({ name: frame.name, data: frame.data }));
    } catch (e) {
      console.error('[wsSend] queued frame could not be sent:', e);
    }
  }
}

/**
 * Send an outbound frame over the shared WS singleton, wrapped in the realtime
 * envelope `{ name, data }` (backend routes by `name`; the fs monitor uses
 * `name === "fs"`, see stage-1 protocol.md v3).
 *
 * Ordered-stream semantics:
 *
 * - Socket OPEN → the frame goes out immediately.
 * - Socket CONNECTING (the handshake is still running) → the frame is queued
 *   and delivered the moment the socket opens. Dropping it here is what left
 *   the Project Explorer showing empty folders: its first `fs/subscribe` is
 *   always sent during the handshake, so it never reached the backend and the
 *   tree never received a directory listing.
 * - No socket at all (the constructor threw) → the frame is dropped and the
 *   caller is told, so it can re-declare its state.
 *
 * Returns `true` when the frame was handed to the socket (directly or via the
 * queue) and `false` only when it was dropped.
 */
export function wsSend(name: string, data: unknown): boolean {
  ensureWs();
  if (!ws) {
    return false;
  }
  if (ws.readyState === WebSocket.CONNECTING) {
    if (wsOutboundQueue.length >= WS_OUTBOUND_QUEUE_LIMIT) {
      // A socket that never opens must not grow the queue without bound.
      wsOutboundQueue.shift();
    }
    wsOutboundQueue.push({ name, data });
    console.debug('[wsSend] queued (connecting)', name);
    return true;
  }
  if (ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    ws.send(JSON.stringify({ name, data }));
    return true;
  } catch (e) {
    console.error('[wsSend] send failed:', e);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Emitter factory (same shape as bridge.buildEmitter)
// ---------------------------------------------------------------------------

type EmitterLike<Params> = {
  on: (callback: Params extends undefined ? () => void : (params: Params) => void) => () => void;
  emit: Params extends undefined ? () => void : (params: Params) => void;
};

export function wsEmitter<Params = undefined>(eventName: string): EmitterLike<Params> {
  return {
    on: (callback: (params: Params) => void) => {
      ensureWs();
      if (!wsListeners.has(eventName)) {
        wsListeners.set(eventName, new Set());
      }
      const cb = callback as WsCallback;
      wsListeners.get(eventName)!.add(cb);
      return () => {
        wsListeners.get(eventName)?.delete(cb);
      };
    },
    emit: (() => {}) as EmitterLike<Params>['emit'],
  };
}

export function wsMappedEmitter<Params = undefined>(
  eventName: string,
  transform: (raw: unknown) => Params
): EmitterLike<Params> {
  const inner = wsEmitter<unknown>(eventName);
  return {
    on: (callback: (params: Params) => void) => {
      return inner.on((raw) => {
        callback(transform(raw));
      });
    },
    emit: (() => {}) as EmitterLike<Params>['emit'],
  };
}

/**
 * Stub emitter for events not yet implemented in the backend.
 */
export function stubEmitter<Params = undefined>(_name: string): EmitterLike<Params> {
  return {
    on: () => () => {},
    emit: (() => {}) as EmitterLike<Params>['emit'],
  };
}
