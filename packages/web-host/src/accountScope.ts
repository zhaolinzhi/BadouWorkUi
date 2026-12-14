/**
 * Account scope resolution — shared by the Electron main process and the
 * WebUI host.
 *
 * Each signed-in AIPaaS account gets its own data directory, so two accounts
 * on one machine never share a SQLite database, a config file or a workspace.
 *
 * The directory key is `sha256(userId)` truncated to 16 hex characters. The
 * raw userId is NEVER part of a path — AIPaaS user ids are arbitrary
 * non-empty strings, so using them directly would let a hostile id escape
 * the accounts root.
 *
 * This module is pure: it joins paths and hashes strings. No filesystem I/O,
 * no Electron — safe to import from any Node process.
 */

import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export type AccountScope = {
  /** The AIPaaS user id. Stored for display and lookup only — never a path. */
  userId: string;
  username: string;
  /** sha256(userId) truncated to 16 hex chars. The account's directory name. */
  key: string;
  /** Backend `--data-dir` for this account. */
  dataDir: string;
  /** Config directory for this account. */
  configDir: string;
};

/** Length of the truncated sha256 digest used as the directory key. */
export const ACCOUNT_KEY_LENGTH = 16;

/** Directory name under the user data root that holds one subdirectory per account. */
export const ACCOUNTS_DIR_NAME = 'accounts';

/** The packaged app's product name (electron-builder `productName`). */
export const APP_NAME_PROD = 'BadouWork';
/** The dev app's name — matches `getDevAppName()` in the desktop main process. */
export const APP_NAME_DEV = 'BadouWork-Dev';

/**
 * Derive the stable directory key for an AIPaaS user id.
 *
 * The digest is truncated to 16 hex characters (64 bits) — short enough to
 * keep paths readable, long enough that a collision between two real accounts
 * is not a practical concern.
 */
export function resolveAccountKey(userId: string): string {
  return createHash('sha256').update(userId, 'utf8').digest('hex').slice(0, ACCOUNT_KEY_LENGTH);
}

/**
 * Resolve the full on-disk scope for one account.
 *
 * @param userId The AIPaaS user id.
 * @param username Display name for the account.
 * @param userDataRoot The user data root holding the per-account directories.
 */
export function resolveAccountScope(userId: string, username: string, userDataRoot: string): AccountScope {
  const key = resolveAccountKey(userId);
  const accountRoot = path.join(userDataRoot, ACCOUNTS_DIR_NAME, key);
  return {
    userId,
    username,
    key,
    dataDir: path.join(accountRoot, 'data'),
    configDir: path.join(accountRoot, 'config'),
  };
}

export type UserDataRootOptions = {
  /** Defaults to `NODE_ENV === 'production'`. */
  isProduction?: boolean;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homedir?: string;
};

/**
 * The Electron `userData` root that holds the per-account directories.
 *
 * The desktop app passes its real path in (Electron owns the truth); a
 * standalone `bun run webui` has no Electron, so the same convention is
 * derived here. `AIONUI_USER_DATA_ROOT` overrides both.
 */
export function resolveDefaultUserDataRoot(options: UserDataRootOptions = {}): string {
  const env = options.env ?? process.env;
  const override = env.AIONUI_USER_DATA_ROOT?.trim();
  if (override) return path.resolve(override);

  const isProduction = options.isProduction ?? env.NODE_ENV === 'production';
  const name = isProduction ? APP_NAME_PROD : APP_NAME_DEV;
  const platform = options.platform ?? process.platform;
  const home = options.homedir ?? os.homedir();

  if (platform === 'win32') {
    return path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), name);
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', name);
  }
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), name);
}
