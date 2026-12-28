/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RootRef } from '../../../pages/conversation/explorer/explorerModel';
import { keyToRef, peKey } from '../../../pages/conversation/explorer/explorerModel';
import { createAionStateAdapter } from './aionStateAdapter';

/**
 * 这个文件跑在 **node** 环境（`vitest.config.ts` 的 node project 收了
 * `packages/desktop/src/renderer/adapters/**`），而 node 没有 localStorage ——
 * 所以这里自己装一个内存版。装的是 `globalThis.localStorage`（adapter 用
 * `typeof localStorage !== 'undefined'` 取它），而不是注入参数：adapter 的
 * 构造签名要跟包的 `FileTreeStateAdapter` 对齐，不该为了测试多开一个口子。
 */
const store = new Map<string, string>();

const localStorageStub = {
  getItem: (key: string): string | null => store.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    store.set(key, String(value));
  },
  removeItem: (key: string): void => {
    store.delete(key);
  },
  clear: (): void => {
    store.clear();
  },
  get length(): number {
    return store.size;
  },
  key: (index: number): string | null => [...store.keys()][index] ?? null,
};

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageStub,
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  store.clear();
  if (originalLocalStorage) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

/** 桌面 `explorerStore` 用的那条记录。 */
const KEY = 'explorer-ui:proj-1';

const root = (peId: string): RootRef => ({ pe_id: peId, title: peId });

const writeRecord = (value: unknown): void => {
  store.set(KEY, JSON.stringify(value));
};

const readRecord = (): unknown => {
  const raw = store.get(KEY);
  return raw ? (JSON.parse(raw) as unknown) : null;
};

describe('createAionStateAdapter', () => {
  describe('load()', () => {
    it('读 explorer-ui:<projectId> 这条桌面既有的记录', () => {
      writeRecord({ expanded: [peKey('peA', 'src')], selected: peKey('peA', 'a.md') });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(state).toEqual({ expanded: [peKey('peA', 'src')], selected: peKey('peA', 'a.md') });
    });

    it('没存过 → 默认展开所有根（首屏不是一棵全收起的空壳）', () => {
      const state = createAionStateAdapter('proj-1', { roots: [root('peA'), root('peB')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', ''), peKey('peB', '')]);
      expect(state?.selected).toBeNull();
    });

    it('记录里展开集为空 → 退回默认展开所有根（与桌面 openProject 的判据一致）', () => {
      writeRecord({ expanded: [] });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA'), root('peB')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', ''), peKey('peB', '')]);
    });

    it('pe 被移除后，旧记录里它的键不复活成孤儿订阅', () => {
      // peB 曾经展开过，现在已不在项目里（移除 / 换掉）。
      writeRecord({
        expanded: [peKey('peA', 'src'), peKey('peB', 'lib')],
        selected: peKey('peB', 'x.md'),
      });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', 'src')]);
      expect(state?.selected).toBeNull();
    });

    it('展开集全被滤成孤儿 → 退回默认展开（不把已消失的 pe 原样还回去）', () => {
      writeRecord({ expanded: [peKey('gone', 'src')] });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', '')]);
    });

    it('pe 还在但目录被删 → 键保留（跨 pe 的孤儿才滤，路径级由包侧管）', () => {
      writeRecord({ expanded: [peKey('peA', 'gone-dir')] });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', 'gone-dir')]);
    });

    it('记录损坏 → 兜空、不抛错（退回默认展开）', () => {
      store.set(KEY, '{ not json');

      expect(() => createAionStateAdapter('proj-1', { roots: [root('peA')] }).load()).not.toThrow();
      expect(createAionStateAdapter('proj-1', { roots: [root('peA')] }).load()?.expanded).toEqual([peKey('peA', '')]);
    });

    it('记录里 expanded 不是数组 → 按空处理（默认展开所有根）', () => {
      writeRecord({ expanded: 'oops', selected: peKey('peA', 'a.md') });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', '')]);
      // selected 与 expanded 各自独立（桌面 `loadUi` 也是分开取的），不受影响。
      expect(state?.selected).toBe(peKey('peA', 'a.md'));
    });

    it('只读自己的 projectId，不碰别的项目的记录', () => {
      writeRecord({ expanded: [peKey('peA', 'x')] });
      store.set('explorer-ui:proj-2', JSON.stringify({ expanded: [peKey('peB', 'y')] }));

      const state = createAionStateAdapter('proj-3', { roots: [root('peA')] }).load();

      expect(state?.expanded).toEqual([peKey('peA', '')]);
      expect(store.get('explorer-ui:proj-2')).toBe(JSON.stringify({ expanded: [peKey('peB', 'y')] }));
    });
  });

  describe('save()', () => {
    it('写回桌面既有的 key 与记录形状', () => {
      createAionStateAdapter('proj-1', { roots: [root('peA')] }).save({
        expanded: [peKey('peA', 'src')],
        selected: peKey('peA', 'a.md'),
      });

      expect(readRecord()).toEqual({ expanded: [peKey('peA', 'src')], selected: peKey('peA', 'a.md') });
    });

    it('没有选中态时不写 selected 键（与桌面 persistUi 同形状）', () => {
      createAionStateAdapter('proj-1', { roots: [root('peA')] }).save({
        expanded: [peKey('peA', '')],
        selected: null,
      });

      expect(readRecord()).toEqual({ expanded: [peKey('peA', '')] });
    });

    it('空写守卫的取舍：全部折叠 → 存的是空集（不守卫，见实现里的说明）', () => {
      writeRecord({ expanded: [peKey('peA', 'src')] });

      createAionStateAdapter('proj-1', { roots: [root('peA')] }).save({ expanded: [], selected: null });

      // 桌面在 openProject 的 leave-persist 那**一个**调用点上会保住旧的展开集；
      // adapter 拿不到调用点，所以这里明确地写空 —— 这是**有意的**取舍，不是漏了。
      expect(readRecord()).toEqual({ expanded: [] });
    });

    it('写失败（配额满）→ 不抛错，包侧照常继续', () => {
      const original = localStorageStub.setItem;
      localStorageStub.setItem = () => {
        throw new Error('QuotaExceededError');
      };
      try {
        expect(() =>
          createAionStateAdapter('proj-1', { roots: [root('peA')] }).save({
            expanded: [peKey('peA', '')],
            selected: null,
          })
        ).not.toThrow();
      } finally {
        localStorageStub.setItem = original;
      }
    });
  });

  describe('身份一致性', () => {
    it('读回的键与桌面 explorerModel 的 peKey 是同一个身份', () => {
      writeRecord({ expanded: [peKey('peA', 'src/deep')] });

      const state = createAionStateAdapter('proj-1', { roots: [root('peA')] }).load();

      expect(keyToRef(state?.expanded[0] ?? '')).toEqual({ pe_id: 'peA', relative_path: 'src/deep' });
    });
  });
});
