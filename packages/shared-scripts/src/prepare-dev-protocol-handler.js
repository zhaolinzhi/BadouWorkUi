/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: MIT
 */

/**
 * macOS 开发态自定义协议(`badouwork://`)的注册准备。
 *
 * 为什么需要它:
 *
 * macOS 上 `app.setAsDefaultProtocolClient(scheme, execPath, args)` **忽略**
 * `execPath` / `args`,只把「当前正在运行的那个 app bundle」登记给 LaunchServices。
 * 开发态跑的是 `node_modules/electron/dist/Electron.app`,而它的 bundle id 是
 * `com.github.Electron` —— 同一个机器上每一个 checkout 的 Electron.app 都是这个 id。
 * 于是:
 *
 *   1. LaunchServices 按 bundle id 反查路径,拿到的多半是**另一个 checkout** 的
 *      Electron.app(哪一份取决于注册顺序,不确定);
 *   2. macOS 唤起它时不会带上 app 路径参数,Electron 就跑起自带的 default app,
 *      弹出一页 "To run a local app, execute the following on the command line:
 *      <electron> path-to-app";
 *   3. 真正在跑的那个 dev app 收不到 `badouwork://auth/callback?...`,
 *      登录回调就这么断了。
 *
 * 修法:在 Electron 启动**之前**改掉 dev bundle 的 Info.plist ——
 *   - `CFBundleIdentifier` 换成一个**按 checkout 路径唯一**的 id
 *     (`com.badouwork.dev.<hash>`),这样 LaunchServices 只会指向当前这一份;
 *   - `CFBundleURLTypes` 里声明 `badouwork`,让系统知道这个 bundle 认这个协议。
 * 然后用 `lsregister -f` 重新登记这个 bundle。
 *
 * 注意必须在 Electron 启动**之前**做:NSBundle 在进程启动时就把 Info.plist 读进
 * 内存了,运行期再改 plist,`[[NSBundle mainBundle] bundleIdentifier]` 拿到的仍是旧值;
 * 更糟的是运行期改 bundle id 会让 Chromium 的子进程用两套 id 去连 Mach 端口,
 * 网络服务会直接崩掉。所以这个脚本挂在 dev 启动脚本的前置钩子上。
 *
 * Why this exists:
 *
 * On macOS `app.setAsDefaultProtocolClient()` registers the *running* bundle and
 * ignores `execPath`/`args`. In dev that bundle is the shared
 * `node_modules/electron/dist/Electron.app`, whose bundle id `com.github.Electron`
 * is identical in every checkout on the machine. LaunchServices then resolves
 * `badouwork://` to whichever copy it likes — often a different checkout — and
 * launches it without an app path, so Electron runs its default app and prints
 * "<electron> path-to-app" instead of delivering the callback to this app.
 *
 * The fix is to give the dev bundle a checkout-unique bundle id and declare the
 * scheme, then re-register the bundle with LaunchServices. It must happen before
 * Electron starts: NSBundle caches Info.plist at launch, and changing the bundle
 * id while the app runs breaks Chromium's helper processes.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/** The scheme the login callback comes back on. Mirrors PROTOCOL_SCHEME in
 *  `packages/desktop/src/process/services/protocolClient.ts`. */
const PROTOCOL_SCHEME = 'badouwork';

/** Prefix of the dev-only bundle id. The hash suffix keeps every checkout
 *  distinct, so LaunchServices can only route the scheme to one of them. */
const DEV_BUNDLE_ID_PREFIX = 'com.badouwork.dev';

/** `CFBundleURLName` written into the dev bundle's URL type entry. */
const URL_TYPE_NAME = 'BadouWork Protocol';

/** macOS ships both of these; there is no npm dependency to keep in sync. */
const PLIST_BUDDY = '/usr/libexec/PlistBuddy';
const LSREGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

/**
 * 找到开发态用的 Electron.app bundle。
 *
 * electron 可能被提升到仓库根的 node_modules,也可能装在 packages/desktop 下,
 * 两个位置都找一遍。
 *
 * Locate the Electron.app bundle used by the dev build. `electron` may be
 * hoisted to the workspace root or installed under `packages/desktop`.
 *
 * @param {string} [repoRoot] 仓库根目录(测试用)
 * @returns {string | null} bundle 路径;找不到返回 null
 */
function resolveElectronBundlePath(repoRoot = REPO_ROOT) {
  const candidates = [
    path.join(repoRoot, 'node_modules', 'electron', 'dist', 'Electron.app'),
    path.join(repoRoot, 'packages', 'desktop', 'node_modules', 'electron', 'dist', 'Electron.app'),
  ];
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'Contents', 'Info.plist'))) ?? null;
}

/**
 * 按 bundle 路径算出一个**每份 checkout 都不相同**的 bundle id。
 *
 * 同一台机器上所有 checkout 的 Electron.app 都叫 `com.github.Electron`,系统按
 * bundle id 反查路径时就会挑错一份。换成带路径哈希的 id 之后,`badouwork://`
 * 只可能指向当前这一份。
 *
 * Derive a bundle id that is unique per checkout. Every checkout's Electron.app
 * ships the same `com.github.Electron` id, so LaunchServices can route the
 * scheme to the wrong copy; a path-derived id makes the mapping unambiguous.
 *
 * @param {string} bundlePath Electron.app bundle 路径
 * @returns {string} 例如 `com.badouwork.dev.3f2a91c4`
 */
function computeDevBundleId(bundlePath) {
  const digest = crypto.createHash('sha1').update(path.resolve(bundlePath)).digest('hex').slice(0, 8);
  return `${DEV_BUNDLE_ID_PREFIX}.${digest}`;
}

/**
 * 判断 PlistBuddy 打印出来的 `CFBundleURLTypes` 里有没有声明这个协议。
 *
 * PlistBuddy 的输出长这样:
 *
 *     Array {
 *         Dict {
 *             CFBundleURLSchemes = Array {
 *                 badouwork
 *             }
 *         }
 *     }
 *
 * 所以只看每个 `CFBundleURLSchemes` 数组块里有没有出现协议名。
 *
 * @param {string} urlTypesDump PlistBuddy `Print :CFBundleURLTypes` 的输出
 * @param {string} scheme 协议名
 * @returns {boolean}
 */
function plistDeclaresScheme(urlTypesDump, scheme) {
  const sections = String(urlTypesDump ?? '').match(/CFBundleURLSchemes\s*=\s*Array\s*\{([^}]*)\}/g) ?? [];
  const escaped = String(scheme).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return sections.some((section) => new RegExp(`\\b${escaped}\\b`).test(section));
}

/**
 * 数一下 `CFBundleURLTypes` 里有几个条目 —— 新条目要挂在数组末尾。
 *
 * @param {string} urlTypesDump PlistBuddy `Print :CFBundleURLTypes` 的输出
 * @returns {number}
 */
function countUrlTypeEntries(urlTypesDump) {
  return (String(urlTypesDump ?? '').match(/\bDict\s*\{/g) ?? []).length;
}

/**
 * 执行一条 PlistBuddy 命令。命令失败(比如 key 不存在)时返回 null 而不是抛错。
 * 抽出来是为了让测试能换成假的实现。
 *
 * Run a single PlistBuddy command, returning null when it fails (for example
 * when the key does not exist). Extracted so tests can substitute a fake.
 *
 * @param {string} command PlistBuddy 命令
 * @param {string} plistPath Info.plist 路径
 * @returns {string | null}
 */
function defaultPlistRunner(command, plistPath) {
  try {
    // stderr 一并收走:PlistBuddy 读不存在的 key 时会往 stderr 写
    // "Entry ... Does Not Exist",那是预期路径,不该刷到 dev 终端上。
    // stderr is captured too — PlistBuddy complains on stderr for a missing
    // key, which is an expected path here and must not spam the dev terminal.
    return execFileSync(PLIST_BUDDY, ['-c', command, plistPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * 准备开发态的协议注册。
 *
 * 流程:
 *   1. 找到 Electron.app bundle;找不到就跳过(不是错误 —— 例如 CI 里根本没装 electron);
 *   2. 把 `CFBundleIdentifier` 换成按路径唯一的 id;
 *   3. 在 `CFBundleURLTypes` 里声明协议;
 *   4. `lsregister -f` 重新登记 bundle,让 LaunchServices 立刻认到新的 id 和协议。
 *
 * Prepare the dev protocol registration: give the Electron.app bundle a
 * checkout-unique bundle id, declare the scheme, and re-register the bundle
 * with LaunchServices.
 *
 * @param {object} [options]
 * @param {string} [options.repoRoot] 仓库根目录
 * @param {string} [options.scheme] 协议名
 * @param {string} [options.platform] 平台(测试用)
 * @param {(command: string, plistPath: string) => string | null} [options.plistRunner] PlistBuddy 执行器(测试用)
 * @param {(bundlePath: string) => void} [options.registerBundle] lsregister 执行器(测试用)
 * @param {(message: string) => void} [options.log] 日志
 * @returns {{ status: string, reason?: string, bundlePath?: string, bundleId?: string }}
 */
function prepareDevProtocolHandler(options = {}) {
  const { repoRoot = REPO_ROOT, scheme = PROTOCOL_SCHEME, platform = process.platform, log = () => {} } = options;

  if (platform !== 'darwin') {
    // Windows / Linux 走的是 argv 传参,不需要这套准备。
    // Windows and Linux deliver the URL through argv; they need none of this.
    return { status: 'skipped', reason: `platform-not-darwin:${platform}` };
  }

  const bundlePath = resolveElectronBundlePath(repoRoot);
  if (!bundlePath) {
    return { status: 'skipped', reason: 'electron-bundle-not-found' };
  }

  const plistPath = path.join(bundlePath, 'Contents', 'Info.plist');
  const desiredBundleId = computeDevBundleId(bundlePath);
  const plistRunner = options.plistRunner ?? defaultPlistRunner;

  const currentBundleId = (plistRunner(`Print :CFBundleIdentifier`, plistPath) ?? '').trim();
  if (currentBundleId === desiredBundleId) {
    // 已经准备好了 —— 每次 dev 启动都会走到这里,所以必须幂等且便宜。
    // Already prepared; this runs on every dev start, so it must be idempotent.
  } else {
    plistRunner(`Set :CFBundleIdentifier ${desiredBundleId}`, plistPath);
  }

  const urlTypesDump = plistRunner('Print :CFBundleURLTypes', plistPath) ?? '';
  if (!plistDeclaresScheme(urlTypesDump, scheme)) {
    const index = countUrlTypeEntries(urlTypesDump);
    if (index === 0) {
      plistRunner('Add :CFBundleURLTypes array', plistPath);
      plistRunner('Add :CFBundleURLTypes:0 dict', plistPath);
      plistRunner(`Add :CFBundleURLTypes:0:CFBundleURLName string ${URL_TYPE_NAME}`, plistPath);
      plistRunner('Add :CFBundleURLTypes:0:CFBundleURLSchemes array', plistPath);
      plistRunner(`Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string ${scheme}`, plistPath);
    } else {
      plistRunner(`Add :CFBundleURLTypes:${index} dict`, plistPath);
      plistRunner(`Add :CFBundleURLTypes:${index}:CFBundleURLName string ${URL_TYPE_NAME}`, plistPath);
      plistRunner(`Add :CFBundleURLTypes:${index}:CFBundleURLSchemes array`, plistPath);
      plistRunner(`Add :CFBundleURLTypes:${index}:CFBundleURLSchemes:0 string ${scheme}`, plistPath);
    }
  }

  if (options.registerBundle) {
    options.registerBundle(bundlePath);
  } else {
    try {
      execFileSync(LSREGISTER, ['-f', bundlePath], { stdio: 'pipe' });
    } catch {
      // lsregister 失败不影响启动 —— 只是协议回调会继续走老路。
      // A failed registration must not block the dev app from starting.
    }
  }

  log(`[dev-protocol] ${scheme}:// → ${desiredBundleId} (${path.relative(repoRoot, bundlePath)})`);

  return { status: 'prepared', bundlePath, bundleId: desiredBundleId };
}

/**
 * 命令行入口:挂在 dev 启动脚本的前置钩子上(`predev` / `prestart` / ...)。
 *
 * 任何失败都只警告、不阻断 —— 协议回调只是开发期的便利功能,不能因为它把整个
 * dev 启动搞挂。
 *
 * CLI entry point, wired to the dev scripts' pre-hooks. Every failure is a
 * warning only: the deep link is a dev convenience and must never keep the app
 * from starting.
 */
function main() {
  try {
    prepareDevProtocolHandler({ log: (message) => console.log(message) });
  } catch (error) {
    console.warn(
      `[dev-protocol] 准备失败,登录回调可能收不到:${error instanceof Error ? error.message : String(error)}`
    );
  }
}

module.exports = {
  PROTOCOL_SCHEME,
  computeDevBundleId,
  countUrlTypeEntries,
  plistDeclaresScheme,
  prepareDevProtocolHandler,
  resolveElectronBundlePath,
};

if (require.main === module) {
  main();
}
