import { Message } from '@arco-design/web-react';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PREVIEW_SCOPE_KEY_PREFIX } from '@/renderer/pages/conversation/Preview/context/previewScope';
import { AIPAAS_BASE_URL } from '@/renderer/api';
import { ensureKnowledgeServerMcp } from '@/renderer/hooks/mcp/ensureDefaultMcpServers';
import { fetchProviders, writeProvidersCache } from '@/renderer/hooks/agent/useModelProviderList';
import { applyNewapiProvider, prepareNewapiCredentials } from '@/renderer/services/newapi';
import { ipcBridge } from '@/common';
import { resetWsForBackendRestart, setBackendPort } from '@/common/adapter/httpBridge';
import { resetAccountState } from '@/renderer/services/account/resetAccountState';
import { isWebAuthMode } from '@/renderer/services/account/webAuth';
import {
  EXTERNAL_AUTH_STORAGE_KEY,
  readExternalAuth,
  writeExternalAuth,
  type ExternalAuthPayload,
} from '@/renderer/services/account/accountStorageKeys';
import { startSessionKeepAlive, type SessionKeepAlive } from '@/renderer/services/account/sessionKeepAlive';
import { decodeTokenExpiry } from '@/renderer/services/account/tokenExpiry';
import { setConversationListSwitching } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';

const LOGOUT_ENDPOINT = `${AIPAAS_BASE_URL}/system/security/logout/logout`;

// The logout request must not hold the sign-out hostage on a slow link.
const LOGOUT_TIMEOUT_MS = 10_000;

/**
 * Tell the main process which account is signed in, and adopt the backend
 * port it reports.
 *
 * The main process may need to restart the backend against the account's own
 * data directory, which changes the port the renderer must talk to.
 *
 * Errors are re-thrown so the caller can surface them with the translation
 * function, which is only available inside the React component.
 *
 * @returns True when the backend was restarted on a new port.
 */
async function activateAccount(userId: string, username: string): Promise<boolean> {
  const result = await ipcBridge.account.setActive.invoke({ userId, username });
  if (result.restarted) {
    // Drop the old socket FIRST. `window.__backendPort` is installed by the
    // preload with `contextBridge.exposeInMainWorld`, which freezes it — so
    // it cannot be written to, and any attempt to do so throws. Resetting the
    // socket first keeps that from skipping the reset, and the socket has to
    // be dropped anyway because it points at the backend that just stopped.
    resetWsForBackendRestart();
    // The bridge keeps its own mutable copy of the port, because the frozen
    // `window.__backendPort` can only ever hold the value from preload time.
    setBackendPort(result.backendPort);
  }
  // The in-app browser partition holds site cookies that may be logged in.
  // Clear it so accounts cannot see each other's sessions.
  //
  // Fire-and-forget: clearing browser data is a hygiene step, not a
  // precondition for the login, and it must not delay the post-login
  // bootstrap that follows.
  void ipcBridge.application.clearBrowserData.invoke().catch((error: unknown) => {
    console.warn('Failed to clear the browser session on account switch:', error);
  });
  return result.restarted;
}

/**
 * Whether the account signing in is a different one from the active one.
 *
 * Signing in again as the same account restarts nothing and leaves nothing
 * stale, so the UI must not show a switching state for it.
 *
 * The main process owns the active account, so it is the only one that can
 * answer this. A failure to answer is treated as "different": showing the
 * switching state is harmless, and assuming "same" would show the previous
 * account's conversations during a real switch.
 */
async function isDifferentAccount(userId: string): Promise<boolean> {
  try {
    const active = await ipcBridge.account.getActive.invoke();
    return active?.userId !== userId;
  } catch (error) {
    console.warn('Failed to read the active account:', error);
    return true;
  }
}

type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

export interface AuthUser {
  id: string;
  username: string;
  token: string;
}

export type TokenExpiredSource = 'task-center' | 'kb-chat' | 'knowledge-base' | 'feedback';

interface AuthContextValue {
  ready: boolean;
  user: AuthUser | null;
  status: AuthStatus;
  completeExternalLogin: (token: string, user: { id: string; username: string }) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  notifyTokenExpired: (source: TokenExpiredSource) => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function clearAuthCache(): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.includes('auth') ||
          key.includes('csrf') ||
          key.includes('token') ||
          key.startsWith(PREVIEW_SCOPE_KEY_PREFIX))
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => localStorage.removeItem(key));
  } catch (error) {
    console.error('Failed to clear auth cache:', error);
  }
}

export const AuthProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>('checking');
  const [ready, setReady] = useState(false);

  const tokenExpiredFiredRef = useRef(false);
  const { t } = useTranslation();

  // Whether a session is currently signed in, readable from a callback that
  // must not re-render when it changes.
  //
  // `notifyTokenExpired` needs this: a 401 that arrives after a sign-out is
  // expected, not a session that expired. It is set where the session
  // actually changes — the sign-out and the sign-in — rather than derived
  // from the render state, because the sign-in is applied asynchronously
  // (the switch is queued) and a caller that asks right after the login was
  // requested must still see the session as signed in.
  const signedInRef = useRef(false);

  // Serializes account switches. The deep-link callback can fire twice (the
  // user retries the SSO, or the OS delivers the URL again), and two
  // overlapping switches would each reset the renderer's caches — the second
  // one clearing what the first one just loaded, and the backend restarting
  // twice in a row.
  const accountSwitchQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * The session keep-alive, kept so a forced sign-out can say how long the
   * session had actually been idle.
   *
   * AIPaaS renews its server-side token cache only when a request passes
   * authentication, and that cache entry expires after an hour by default —
   * nothing in the renderer keeps it alive, so an idle session used to be
   * revoked by the server and the user was bounced to the login page even
   * though their JWT still had days left on it.
   */
  const keepAliveRef = useRef<SessionKeepAlive | null>(null);

  // The latest `completeExternalLogin`, so the deep-link subscription below
  // can stay mounted for the app's lifetime without re-subscribing on every
  // render.
  const completeExternalLoginRef = useRef<
    ((token: string, payload: { id: string; username: string }) => Promise<void>) | null
  >(null);

  // The deep-link callback that carries the login token.
  //
  // It is handled here rather than on the login page because this provider
  // is mounted for the whole app lifetime: the login page is a lazily-loaded
  // chunk, so a callback that lands while the chunk is still loading would be
  // emitted into the void — the event is delivered straight through IPC with
  // no buffering on either side — and the user would sit on the login page
  // with a valid token and no way forward.
  //
  // The provider also claims a token that arrived before it subscribed, which
  // is the same race from the other side. Both routes deliver the SAME
  // payload, so the token is deduped here: applying it twice would switch the
  // account twice, and the second switch would race a sign-out that happened
  // in between — the backend start would be cancelled and the user would be
  // told the account switch failed.
  useEffect(() => {
    const appliedTokens = new Set<string>();

    const handle = (payload: { token: string; user: { id: string; username: string } }) => {
      if (appliedTokens.has(payload.token)) return;
      appliedTokens.add(payload.token);
      void completeExternalLoginRef.current?.(payload.token, {
        id: payload.user.id,
        username: payload.user.username,
      });
    };

    const unsubscribe = ipcBridge.auth.externalLoginCompleted.on(handle);

    // web 模式没有 Electron 主进程，`claimPending` 永远不会应答——跳过，
    // 否则留下一个永不 settle 的悬挂 promise。
    if (!isWebAuthMode()) {
      void ipcBridge.auth.claimPending
        .invoke()
        .then((pending) => {
          if (pending) handle(pending);
        })
        .catch(() => {
          /* no pending token — the event above is the normal path */
        });
    }

    return unsubscribe;
  }, []);

  const refresh = useCallback(async () => {
    setStatus('checking');
    // 网页端也用 external_auth 判定登录态 —— 那是 AIPaaS 的身份,
    // 与桌面端同一份数据、同一套语义。
    const stored = readExternalAuth();
    if (stored) {
      signedInRef.current = true;
      // The session is valid again the moment it is (re-)established, so the
      // "token expired" guard is cleared here.
      //
      // `completeExternalLogin` does the same for the desktop deep-link
      // sign-in. The web sign-in has no deep link: the login page writes
      // `external_auth` and then calls `refresh()`, so this is the only
      // place where the web path can learn that a new session started.
      tokenExpiredFiredRef.current = false;
      setUser({ id: stored.userId, username: stored.username, token: stored.token });
      setStatus('authenticated');
    } else {
      signedInRef.current = false;
      setUser(null);
      setStatus('unauthenticated');
    }
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * Keep the AIPaaS session alive while the app is open.
   *
   * The server renews its token cache on every authenticated request, and
   * that cache entry expires after an hour by default. Without a request of
   * its own the renderer never renewed it, so an idle session was revoked
   * server-side and the next AIPaaS-backed feature bounced the user to the
   * login page — days before their JWT actually expired.
   *
   * The keep-alive is restarted whenever the token changes, and stopped when
   * the session ends.
   */
  useEffect(() => {
    const token = user?.token;
    if (!token) return;
    const keepAlive = startSessionKeepAlive({ getToken: () => token });
    keepAliveRef.current = keepAlive;
    return () => {
      keepAlive.stop();
      keepAliveRef.current = null;
    };
  }, [user?.token]);

  const performExternalLogin = useCallback(
    async (token: string, payload: { id: string; username: string }) => {
      const record: ExternalAuthPayload = {
        token,
        userId: payload.id,
        username: payload.username,
      };
      try {
        writeExternalAuth(record);
      } catch (error) {
        console.error('Failed to persist external_auth:', error);
      }
      setUser({ id: payload.id, username: payload.username, token });
      setStatus('authenticated');
      setReady(true);

      // Log when the token itself expires. The token is valid for seven days,
      // but the server stops honouring it much sooner — this line is what
      // tells the two apart when a session is refused.
      const tokenExpiry = decodeTokenExpiry(token);
      console.info('[aipaas-auth] signed in', {
        userId: payload.id,
        tokenExpiresAt: tokenExpiry === null ? null : new Date(tokenExpiry).toISOString(),
        tokenExpiresInMs: tokenExpiry === null ? null : tokenExpiry - Date.now(),
      });

      // Fetch the NewAPI key NOW, before the account switch.
      //
      // This step only talks to AIPAAS — it does not touch the local backend —
      // so it can run while the switch below restarts the backend (which
      // takes seconds). Starting it later would put the external round-trip
      // behind the restart, and the "系统模型"(默认 / deepseek-v4-flash) is
      // exactly what the user waits for.
      //
      // The promise is handed to `applyNewapiProvider` further down, where
      // the backend is ready to receive the provider.
      const preparedCredentials = prepareNewapiCredentials(token).catch((): null => null);

      // Switch the backend to this account's data directory before anything
      // talks to it — the backend may have been serving another account's
      // database.
      //
      // The conversation list is hidden for the whole switch. The rows on
      // screen belong to the account being switched away from, and the
      // backend restart takes seconds — long enough for the user to read
      // (and click) the previous account's conversations. So the list is
      // dropped before the restart begins and the sidebar shows a loading
      // state until the new account's data arrives.
      //
      // Only when the account actually changes: signing in again as the same
      // account restarts nothing and leaves nothing stale, so the list must
      // not flicker.
      const switchingAccount = await isDifferentAccount(payload.id);
      if (switchingAccount) {
        setConversationListSwitching(true);
      }
      let backendRestarted = false;
      let accountSwitchFailed = false;
      try {
        backendRestarted = await activateAccount(payload.id, payload.username);
      } catch (error) {
        accountSwitchFailed = true;
        console.error('Failed to activate the account scope:', error);
        // The app is now signed in but pointing at the previous account's
        // data. Tell the user rather than letting them write into the wrong
        // account's database.
        Message.error(t('common.accountSwitchFailed'));
      }

      try {
        if (backendRestarted) {
          // The backend now serves a different account's data, so everything
          // the renderer cached for the previous account is wrong: the
          // conversation list, the project tree, the assistants, the
          // providers, the settings.
          //
          // Drop that state explicitly instead of reloading the page: a
          // reload tore down the whole renderer and left the window blank
          // while it came back. Every cache that can hold account data
          // registers a reset in `resetAccountState` — a store that is not
          // registered there keeps the previous account's data, so new ones
          // must be added to it.
          //
          // This runs BEFORE the post-login bootstraps below: those populate
          // the provider list and the knowledge-base servers for the new
          // account, and a later cache clear would throw that work away.
          //
          // `reload: true` — the backend now serves the new account's data
          // directory, so the renderer must load from it. The conversation
          // list in particular fetches only once on mount and would
          // otherwise stay empty.
          //
          // `keepAuth: true` — the identity was written a few lines above,
          // and this reset clears the account-scoped localStorage keys.
          // Without this the switch would delete the session it had just
          // established: the renderer keeps working from memory, but the next
          // reload finds no session and bounces the user back to the login
          // page.
          await resetAccountState({ reload: true, keepAuth: true });
        }
        // Nothing was restarted — the same account signed in again, so
        // nothing was stale and the state must not be touched. (A failed
        // switch lands here too: the backend still serves the previous
        // account, whose data the renderer is still showing.)
      } finally {
        // The list is on its way. The loading state ends here; the rows fill
        // in when the fetch lands. It has to end even if the reset threw —
        // otherwise the sidebar would show a loading state forever.
        if (switchingAccount) {
          setConversationListSwitching(false);
        }
      }

      // The backend now serves this account's data — publish the provider
      // list, so the model picker is filled in right away.
      //
      // This has to happen AFTER `resetAccountState`: that call clears every
      // SWR key, and SWR does not re-fetch for a key that is already mounted
      // (the hook only revalidates on mount, focus or reconnect — all of
      // which are off here). A cleared cache therefore stays cleared until
      // something writes to it, and the model list would sit empty.
      //
      // The list is published even when there is no NewAPI key: the old
      // implementation returned early in that case and never wrote the
      // cache, so the model list stayed blank until the user navigated away
      // and back.
      //
      // A failed switch is the one case where this must not run: the backend
      // still serves the PREVIOUS account, and writing the provider there
      // would put it in the wrong account's database.
      if (accountSwitchFailed) {
        console.warn('Skipping the provider bootstrap: the backend still serves the previous account.');
      } else {
        try {
          const providerList = await fetchProviders().catch((): null => null);
          if (providerList) {
            const apiKey = await preparedCredentials;
            const merged = apiKey ? await applyNewapiProvider(apiKey, providerList) : providerList;
            // The user may have signed out while the backend was restarting.
            // Publishing the list then would put the signed-out account's
            // models back on screen.
            if (readExternalAuth()?.token === token) {
              await writeProvidersCache(merged);
            }
          }
        } catch (error) {
          console.error('Failed to publish the provider list after login:', error);
        }
      }
      // Fire-and-forget: ensure the default knowledge-base MCP server exists after login.
      void ensureKnowledgeServerMcp();
    },
    [t]
  );

  const completeExternalLogin = useCallback(
    async (token: string, payload: { id: string; username: string }) => {
      // The session is valid again the moment the login succeeds, so the
      // "token expired" guard is cleared synchronously — before the queued
      // switch below, which may still be waiting its turn.
      tokenExpiredFiredRef.current = false;
      // The session counts as signed in from here on, not from when the
      // queued switch happens to run: a token-expiry report that arrives
      // while the switch is still pending must still be acted on.
      signedInRef.current = true;

      // Queued: a second deep-link callback must not run on top of this one.
      //
      // The queue never wedges: it continues on failure, and the failure is
      // reported rather than swallowed. A switch that cannot complete must
      // not leave the user on the login page with no explanation.
      const run = accountSwitchQueueRef.current.then(
        () => performExternalLogin(token, payload),
        () => performExternalLogin(token, payload)
      );
      accountSwitchQueueRef.current = run.then(
        (): undefined => undefined,
        (): undefined => undefined
      );

      try {
        await run;
      } catch (error) {
        console.error('Failed to complete the account switch:', error);
        Message.error(t('common.accountSwitchFailed'));
      }
    },
    [t]
  );

  // Keep the deep-link subscription pointed at the current implementation.
  // Done in an effect rather than during render: a render may be discarded,
  // and the ref must only ever hold a callback that was actually committed.
  useEffect(() => {
    completeExternalLoginRef.current = completeExternalLogin;
  }, [completeExternalLogin]);

  const logout = useCallback(async () => {
    // The token has to be read before the local identity is cleared: the
    // logout request is authenticated with it, and after the clear there is
    // nothing left to read.
    //
    // Both platforms hold the same AIPaaS JWT — web mode logs in against
    // AIPaaS too — so both have to invalidate that session server-side. The
    // token is valid for seven days; without this call a signed-out client
    // still holds a credential the server accepts.
    const token = readExternalAuth()?.token;
    if (token) {
      try {
        // The request is bounded: on a slow link it could hang for minutes,
        // and the sign-out (clearing the local identity) waits for it. A
        // timeout keeps the sign-out responsive — the request is best effort
        // anyway, a failure only means the server-side session stays valid.
        await fetch(LOGOUT_ENDPOINT, {
          method: 'POST',
          headers: { token },
          signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS),
        });
      } catch (error) {
        console.error('Logout request failed:', error);
      }
    }

    // web 模式：网页端没有 Electron 账号作用域要释放，数据目录也不随登录变化，
    // 登出就是清掉本地登录态。
    if (isWebAuthMode()) {
      signedInRef.current = false;
      setUser(null);
      setStatus('unauthenticated');
      // 先把 external_auth 删掉，再走 resetAccountState()：后者内部没有
      // try/catch，它一旦抛错，身份必须已经被移除了。resetAccountState() 会
      // 调 clearAccountStorage()（未传 keepAuth），连带清掉所有账号作用域的
      // key —— 所以这里的 removeItem 在生产里是 belt-and-braces。
      //
      // 这里不用桌面端那套 clearAuthCache()：它按「带 auth/csrf/token 字样」
      // 扫全表，而浏览器里 localStorage 与同源的其他页面共享，这种清扫在这里
      // 没有依据。
      try {
        localStorage.removeItem(EXTERNAL_AUTH_STORAGE_KEY);
      } catch (error) {
        console.error('Failed to clear external_auth:', error);
      }
      await resetAccountState();
      return;
    }

    // Stop the backend and release the account's data directory.
    //
    // Fire-and-forget on purpose: the main process stops the backend, which
    // can take a moment, and the local session must not stay "signed in"
    // while that happens. The UI flips to signed-out immediately; the
    // backend release follows.
    void ipcBridge.account.clearActive.invoke().catch((error: unknown) => {
      console.error('Failed to clear the account scope:', error);
    });
    signedInRef.current = false;
    setUser(null);
    setStatus('unauthenticated');
    clearAuthCache();
    // The renderer holds the signed-out account's data in memory — the
    // conversation list, the project tree, the assistants, the providers.
    // Drop it explicitly so none of it is left behind for whoever signs in
    // next; reloading the page used to do this, at the cost of a blank
    // window while the renderer came back.
    await resetAccountState();
  }, []);

  const notifyTokenExpired = useCallback(
    (source: TokenExpiredSource) => {
      // web 与桌面走同一条路径。
      //
      // 网页端现在也是用 AIPaaS 登录的：`external_auth` 里存的就是 AIPaaS 的
      // JWT，refresh() 把它放进 user.token，keep-alive 也拿它打 AIPaaS。
      // 所以 AIPaaS 侧的 401 不再是「这个功能在 web 下用不了」——它就是会话
      // 真的过期了。而 AIPaaS 服务端的 token 缓存窗口只有约 1 小时（靠请求
      // 续期），网页端空闲超过这个窗口后，服务端会拒掉这个 token；用户却会
      // 带着失效 token 继续停在「已登录」状态，功能一调就 401，既没有提示，
      // 也永远不会被送回登录页。
      //
      // 调用方全部是 AIPaaS 侧的请求：知识库列表、问知识库（kb-chat）、反馈、
      // 知识库子应用（`auth:expired`）。本地后端不走 AIPaaS 那套 token 鉴权，
      // 它的 401 也不会流到这里，所以不需要额外区分。

      // Already signed out: nothing to expire.
      //
      // Signing out invalidates the token, so a request that was already in
      // flight comes back 401 — and that is expected, the user just signed
      // out on purpose. Reporting it would tell them "登录已过期，请重新登录"
      // on top of the sign-out they just performed, and the second logout it
      // triggers would race the first one's account teardown.
      if (!signedInRef.current) return;
      if (tokenExpiredFiredRef.current) return;
      tokenExpiredFiredRef.current = true;

      // Record how long the session had been idle before the server refused
      // it. A stale session is not the same thing as an expired token: the
      // token lives for seven days, but the server stops honouring it after
      // an hour without a request. This line is what tells the two apart.
      const keepAlive = keepAliveRef.current;
      const lastSuccessAt = keepAlive?.getLastSuccessAt() ?? null;
      // Read the token back from storage rather than from `user`: this
      // callback is captured by effects with an empty dependency list, so it
      // must not depend on the render state to stay stable.
      const tokenExpiry = decodeTokenExpiry(readExternalAuth()?.token ?? '');
      console.warn('[aipaas-auth] session refused by the server', {
        source,
        lastKeepAlive: keepAlive?.getLastResult() ?? null,
        idleMinutes: lastSuccessAt === null ? null : Math.round((Date.now() - lastSuccessAt) / 60_000),
        tokenExpiresAt: tokenExpiry === null ? null : new Date(tokenExpiry).toISOString(),
      });

      Message.warning(t('common.sessionExpired'));
      setTimeout(() => {
        void logout();
      }, 1000);
    },
    [logout, t]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      user,
      status,
      completeExternalLogin,
      logout,
      refresh,
      notifyTokenExpired,
    }),
    [completeExternalLogin, logout, notifyTokenExpired, ready, refresh, status, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
