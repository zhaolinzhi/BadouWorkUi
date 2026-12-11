import { describe, expect, it } from 'vitest';
import { buildSubagentStatusView } from '@/renderer/components/agent/subagent/useSubagentStatus';

describe('buildSubagentStatusView', () => {
  it('counts running tasks and totals', () => {
    const view = buildSubagentStatusView(
      [
        { id: 't1', title: 'a', status: 'in_progress', owner: undefined },
        { id: 't2', title: 'b', status: 'pending', owner: undefined },
        { id: 't3', title: 'c', status: 'completed', owner: undefined },
      ],
      [{ slotId: 's1', name: 'Researcher', state: 'running' }]
    );
    expect(view.runningCount).toBe(1);
    expect(view.totalCount).toBe(3);
    expect(view.activeCount).toBe(1);
    expect(view.activeAgents).toHaveLength(1);
  });

  it('returns an empty view for no data', () => {
    expect(buildSubagentStatusView([], [])).toEqual({
      tasks: [],
      runningCount: 0,
      totalCount: 0,
      activeCount: 0,
      activeAgents: [],
    });
  });

  it('does not count queued agents as active', () => {
    const view = buildSubagentStatusView([], [{ slotId: 's1', name: 'Tester', state: 'queued' }]);
    expect(view.activeCount).toBe(0);
    expect(view.activeAgents).toHaveLength(1);
  });
});
