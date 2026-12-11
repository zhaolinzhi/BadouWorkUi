/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  PROTOCOL_SCHEME,
  computeDevBundleId,
  countUrlTypeEntries,
  plistDeclaresScheme,
  prepareDevProtocolHandler,
  resolveElectronBundlePath,
} = require('../../../packages/shared-scripts/src/prepare-dev-protocol-handler.js') as {
  PROTOCOL_SCHEME: string;
  computeDevBundleId: (bundlePath: string) => string;
  countUrlTypeEntries: (urlTypesDump: string) => number;
  plistDeclaresScheme: (urlTypesDump: string, scheme: string) => boolean;
  prepareDevProtocolHandler: (options?: {
    repoRoot?: string;
    scheme?: string;
    platform?: string;
    plistRunner?: (command: string, plistPath: string) => string | null;
    registerBundle?: (bundlePath: string) => void;
    log?: (message: string) => void;
  }) => { status: string; reason?: string; bundlePath?: string; bundleId?: string };
  resolveElectronBundlePath: (repoRoot?: string) => string | null;
};

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_SCHEME as APP_PROTOCOL_SCHEME } from '@/process/services/protocolClient';

const SCHEME = 'badouwork';

describe('协议名', () => {
  it('准备脚本声明的协议跟桌面端注册的是同一个', () => {
    // The script declares the scheme in the dev bundle's Info.plist and the
    // app registers it with the OS — if the two drift, the callback is routed
    // to a bundle that never claims it.
    expect(PROTOCOL_SCHEME).toBe(APP_PROTOCOL_SCHEME);
  });
});

/** PlistBuddy prints `CFBundleURLTypes` like this. */
const URL_TYPES_DUMP = `Array {
    Dict {
        CFBundleTypeRole = Editor
        CFBundleURLName = BadouWork Protocol
        CFBundleURLSchemes = Array {
            badouwork
        }
    }
}`;

/**
 * A stand-in for PlistBuddy that keeps the plist state in memory and records
 * every command, so the flow can be asserted without touching a real plist.
 */
function createFakePlist(state: { bundleId: string; urlTypesDump: string | null }) {
  const commands: string[] = [];
  const runner = (command: string): string | null => {
    commands.push(command);
    if (command.startsWith('Print :CFBundleIdentifier')) return state.bundleId;
    if (command.startsWith('Print :CFBundleURLTypes')) return state.urlTypesDump;
    if (command.startsWith('Set :CFBundleIdentifier ')) {
      state.bundleId = command.slice('Set :CFBundleIdentifier '.length);
    }
    return '';
  };
  return { commands, runner, state };
}

/** Build a throwaway repo root that looks like a checkout with electron installed. */
function createFakeRepo(bundleId = 'com.github.Electron'): string {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-protocol-'));
  const contentsDir = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents');
  fs.mkdirSync(contentsDir, { recursive: true });
  fs.writeFileSync(
    path.join(contentsDir, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>\n`
  );
  return repoRoot;
}

describe('computeDevBundleId', () => {
  it('同一份 bundle 永远算出同一个 id', () => {
    // The id has to be stable: a changing id would re-point the scheme on
    // every dev start.
    expect(computeDevBundleId('/repo/node_modules/electron/dist/Electron.app')).toBe(
      computeDevBundleId('/repo/node_modules/electron/dist/Electron.app')
    );
  });

  it('不同 checkout 算出不同的 id', () => {
    // Every checkout ships the same `com.github.Electron` id, which is exactly
    // why macOS routes the callback to the wrong copy.
    expect(computeDevBundleId('/repo-a/node_modules/electron/dist/Electron.app')).not.toBe(
      computeDevBundleId('/repo-b/node_modules/electron/dist/Electron.app')
    );
  });

  it('用的是 dev 专用前缀,不会跟打包版撞 id', () => {
    expect(computeDevBundleId('/repo/node_modules/electron/dist/Electron.app')).toMatch(
      /^com\.badouwork\.dev\.[0-9a-f]{8}$/
    );
  });
});

describe('plistDeclaresScheme', () => {
  it('认得出 PlistBuddy 打印出来的协议声明', () => {
    expect(plistDeclaresScheme(URL_TYPES_DUMP, SCHEME)).toBe(true);
  });

  it('别的协议不算数', () => {
    expect(plistDeclaresScheme(URL_TYPES_DUMP, 'otherwork')).toBe(false);
  });

  it('没有 CFBundleURLTypes 时不算声明过', () => {
    expect(plistDeclaresScheme('', SCHEME)).toBe(false);
  });
});

describe('countUrlTypeEntries', () => {
  it('数出条目个数', () => {
    expect(countUrlTypeEntries(URL_TYPES_DUMP)).toBe(1);
    expect(countUrlTypeEntries('')).toBe(0);
  });
});

describe('resolveElectronBundlePath', () => {
  it('找不到 electron 时返回 null', () => {
    expect(resolveElectronBundlePath(path.join(os.tmpdir(), 'no-such-repo-xyz'))).toBeNull();
  });

  it('能找到仓库里的 Electron.app', () => {
    const repoRoot = createFakeRepo();
    expect(resolveElectronBundlePath(repoRoot)).toBe(
      path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app')
    );
  });
});

describe('prepareDevProtocolHandler', () => {
  it('非 macOS 直接跳过', () => {
    // Windows and Linux deliver the deep link through argv; they need none of this.
    const result = prepareDevProtocolHandler({ platform: 'win32', repoRoot: '/no/such/repo' });
    expect(result.status).toBe('skipped');
    expect(result.reason).toBe('platform-not-darwin:win32');
  });

  it('找不到 Electron.app 时跳过', () => {
    const result = prepareDevProtocolHandler({
      platform: 'darwin',
      repoRoot: path.join(os.tmpdir(), 'no-such-repo-xyz'),
    });
    expect(result.status).toBe('skipped');
    expect(result.reason).toBe('electron-bundle-not-found');
  });

  it('把 bundle id 换成按 checkout 唯一的,并声明协议', () => {
    const repoRoot = createFakeRepo();
    const fake = createFakePlist({ bundleId: 'com.github.Electron', urlTypesDump: null });
    const registered: string[] = [];

    const result = prepareDevProtocolHandler({
      platform: 'darwin',
      repoRoot,
      plistRunner: fake.runner,
      registerBundle: (bundlePath) => registered.push(bundlePath),
    });

    const bundlePath = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app');
    expect(result.status).toBe('prepared');
    expect(result.bundleId).toBe(computeDevBundleId(bundlePath));
    expect(fake.state.bundleId).toBe(computeDevBundleId(bundlePath));
    expect(fake.commands).toContain(`Set :CFBundleIdentifier ${computeDevBundleId(bundlePath)}`);
    expect(fake.commands).toContain('Add :CFBundleURLTypes array');
    expect(fake.commands).toContain(`Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string ${SCHEME}`);
    // The bundle has to be re-registered so LaunchServices picks up the new id.
    expect(registered).toEqual([bundlePath]);
  });

  it('已经是目标状态时不再改 plist', () => {
    // The hook runs on every dev start; rewriting the plist each time would
    // fight with a running instance of the same bundle.
    const repoRoot = createFakeRepo();
    const bundlePath = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app');
    const fake = createFakePlist({ bundleId: computeDevBundleId(bundlePath), urlTypesDump: URL_TYPES_DUMP });

    prepareDevProtocolHandler({
      platform: 'darwin',
      repoRoot,
      plistRunner: fake.runner,
      registerBundle: () => {},
    });

    expect(fake.commands.some((command) => command.startsWith('Set :'))).toBe(false);
    expect(fake.commands.some((command) => command.startsWith('Add :'))).toBe(false);
  });
});

describe.runIf(process.platform === 'darwin')('prepareDevProtocolHandler (real plist)', () => {
  it('真的改好了一份 Info.plist', () => {
    const repoRoot = createFakeRepo();
    const contentsDir = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents');

    const result = prepareDevProtocolHandler({ platform: 'darwin', repoRoot, registerBundle: () => {} });

    expect(result.status).toBe('prepared');
    const plist = fs.readFileSync(path.join(contentsDir, 'Info.plist'), 'utf8');
    expect(plist).toContain(result.bundleId ?? '');
    expect(plist).toContain(SCHEME);
  });
});
