/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { mapSubagentRoster } from '@/renderer/components/agent/subagent/subagentStatus';

describe('mapSubagentRoster', () => {
  it('maps starting and running subagents to active states', () => {
    const agents = mapSubagentRoster([
      { subagent_id: 's1', name: 'reader', task: 'read the repo', status: 'starting' },
      { subagent_id: 's2', name: 'writer', task: 'write the summary', status: 'running' },
    ]);

    expect(agents).toHaveLength(2);
    expect(agents[0]).toMatchObject({ slotId: 's1', name: 'reader', state: 'starting' });
    expect(agents[0].taskTitle).toBe('read the repo');
    expect(agents[1]).toMatchObject({ slotId: 's2', state: 'running' });
  });

  it('drops terminal subagents from the active list', () => {
    const agents = mapSubagentRoster([
      { subagent_id: 's1', name: 'done', task: 'x', status: 'completed' },
      { subagent_id: 's2', name: 'stopped', task: 'y', status: 'cancelled' },
    ]);
    expect(agents).toHaveLength(0);
  });

  it('maps a failed subagent to the blocked state so it stays visible', () => {
    const agents = mapSubagentRoster([{ subagent_id: 's1', name: 'broken', task: 'x', status: 'failed' }]);
    expect(agents).toHaveLength(1);
    expect(agents[0].state).toBe('blocked');
  });

  it('ignores unknown statuses instead of inventing a state', () => {
    const agents = mapSubagentRoster([{ subagent_id: 's1', name: 'weird', task: 'x', status: 'not-a-status' }]);
    expect(agents).toHaveLength(0);
  });

  it('returns an empty list for an empty roster', () => {
    expect(mapSubagentRoster([])).toEqual([]);
  });
});
