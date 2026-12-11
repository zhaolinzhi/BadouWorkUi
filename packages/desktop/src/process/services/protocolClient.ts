/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'path';
import { app } from 'electron';

/**
 * The custom scheme the OS hands the login callback back on.
 *
 * `aipaas-front` redirects to `<scheme>://auth/callback?token=...` after SSO —
 * see `EXTERNAL_LOGIN_DEEPLINK_PATH` in `@renderer/api/config`.
 */
export const PROTOCOL_SCHEME = 'badouwork';

/**
 * The app path the OS has to launch to deliver a deep link in dev.
 *
 * Windows and Linux put the URL on the command line of the registered
 * executable, so the executable needs to know which app to start. `electron-vite`
 * launches `electron .`, so `argv[1]` is that app path.
 */
function devProtocolArgs(): string[] {
  const appPath = process.argv[1];
  return appPath ? [path.resolve(appPath)] : [];
}

/**
 * Register `badouwork://` with the OS, so the login callback can come back.
 *
 * macOS ignores the executable path and the arguments: `setAsDefaultProtocolClient`
 * registers the *running bundle* instead. In dev that bundle is the shared
 * `node_modules/electron/dist/Electron.app`, whose bundle id (`com.github.Electron`)
 * is identical in every checkout on the machine — so LaunchServices may route the
 * callback to a different checkout's Electron.app, which then runs Electron's
 * default app instead of this one. The dev preparation script
 * (`packages/shared-scripts/src/prepare-dev-protocol-handler.js`) gives the
 * bundle a checkout-unique id before Electron starts, which is what makes the
 * macOS registration point at this app.
 *
 * @returns Whether the OS accepted the registration.
 */
export function registerProtocolClient(): boolean {
  const registered = process.defaultApp
    ? app.setAsDefaultProtocolClient(PROTOCOL_SCHEME, process.execPath, devProtocolArgs())
    : app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);

  if (!registered) {
    console.warn(`[ProtocolClient] the OS refused to register ${PROTOCOL_SCHEME}://`);
  }
  return registered;
}
