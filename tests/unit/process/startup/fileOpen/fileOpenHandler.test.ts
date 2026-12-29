import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const emitted: Array<{ path: string }> = [];
const registeredProviders = new Map<string, () => unknown>();

vi.mock('@/common', () => ({
  ipcBridge: {
    fileOpen: {
      received: {
        emit: (payload: { path: string }) => {
          emitted.push(payload);
        },
      },
      claimPending: {
        provider: (handler: () => unknown) => {
          registeredProviders.set('file-open.claim-pending', handler);
        },
      },
    },
  },
}));

vi.mock('electron', () => ({
  app: {
    on: vi.fn(),
  },
}));

import {
  dispatchOpenedFile,
  installFileOpenHandler,
  resetFileOpenStateForTest,
} from '@process/startup/fileOpen/fileOpenHandler';
import { app } from 'electron';

describe('fileOpenHandler', () => {
  let tempDir: string;
  let documentPath: string;

  beforeEach(() => {
    // 模块级状态（forwardedPaths / pending 队列）会跨用例累积 —— 不重置的话
    // 前面用例注册过的路径会让后面的断言全部落空。
    resetFileOpenStateForTest();
    emitted.length = 0;
    registeredProviders.clear();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-open-'));
    documentPath = path.join(tempDir, 'note.md');
    fs.writeFileSync(documentPath, '# hello', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('forwards an existing document to the renderer', () => {
    dispatchOpenedFile(documentPath);
    expect(emitted).toEqual([{ path: documentPath }]);
  });

  it('ignores a path that does not exist', () => {
    dispatchOpenedFile(path.join(tempDir, 'missing.md'));
    expect(emitted).toEqual([]);
  });

  it('ignores a directory', () => {
    dispatchOpenedFile(tempDir);
    expect(emitted).toEqual([]);
  });

  it('ignores an extension we did not register', () => {
    const other = path.join(tempDir, 'archive.zip');
    fs.writeFileSync(other, 'x', 'utf8');
    dispatchOpenedFile(other);
    expect(emitted).toEqual([]);
  });

  it('ignores the same path twice', () => {
    dispatchOpenedFile(documentPath);
    dispatchOpenedFile(documentPath);
    expect(emitted).toEqual([{ path: documentPath }]);
  });

  it('holds the opened file until the renderer claims it', () => {
    // provider 只在 installFileOpenHandler 里注册 —— 不调用的话这个用例拿不到它
    installFileOpenHandler();
    dispatchOpenedFile(documentPath);
    const provider = registeredProviders.get('file-open.claim-pending');
    expect(provider).toBeDefined();
    // 前面几个用例也各自入队过，所以断言"包含"而不是"等于"
    expect(provider?.() as string[]).toContain(documentPath);
    // 领取一次之后就不再重复
    expect(provider?.()).toEqual([]);
  });

  it('registers the macOS open-file listener', () => {
    installFileOpenHandler();
    expect(app.on).toHaveBeenCalledWith('open-file', expect.any(Function));
  });
});
