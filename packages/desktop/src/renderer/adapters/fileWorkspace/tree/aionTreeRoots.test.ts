/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import type { ProjectEntryDto } from '@/common/types/project';

import { peKey } from '../peRef';
import { toAionRoots } from './aionTreeRoots';

const entry = (over: Partial<ProjectEntryDto>): ProjectEntryDto => ({
  pe_id: 'peA',
  role: 'workspace',
  display_name: null,
  display_path: '/x/app',
  order_index: 0,
  runtime_status: 'available',
  ...over,
});

describe('toAionRoots', () => {
  it('根的显示名走 display_name → basename → pe_id 三级回退', () => {
    const roots = toAionRoots([
      entry({ pe_id: 'pe1', display_name: '  项目A  ', display_path: '/x/app' }),
      entry({ pe_id: 'pe2', display_name: null, display_path: '/y\\lib' }),
      entry({ pe_id: 'pe3', display_name: null, display_path: '' }),
    ]);
    expect(roots.map((r) => r.name)).toEqual(['项目A', 'lib', 'pe3']);
  });

  it('unavailable 的根：unavailable=true；removable 按 role 与 workspace_pe_id 算', () => {
    const roots = toAionRoots(
      [entry({ pe_id: 'ws', role: 'workspace' }), entry({ pe_id: 'at', role: 'attached', runtime_status: 'missing' })],
      { workspacePeId: 'ws' }
    );
    expect(roots[0].meta).toMatchObject({ unavailable: false, removable: false });
    expect(roots[1].meta).toMatchObject({ unavailable: true, removable: true });
  });

  it('statusIcon 只在 unavailable 时给', () => {
    const roots = toAionRoots([entry({ runtime_status: 'permission_denied' })]);
    expect(roots[0].meta?.statusIcon).toBeTruthy();

    const ok = toAionRoots([entry({ runtime_status: 'available' })]);
    expect(ok[0].meta?.statusIcon).toBeUndefined();
  });

  it('ref 是 peKey 字符串（包内按字符串身份工作）', () => {
    const roots = toAionRoots([entry({ pe_id: 'pe1' })]);
    expect(roots[0].ref).toBe(peKey('pe1', ''));
  });
});
