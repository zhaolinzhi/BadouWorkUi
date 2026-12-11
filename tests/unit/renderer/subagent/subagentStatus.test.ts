import { describe, expect, it } from 'vitest';
import {
  buildActiveAgents,
  completedRatio,
  countActive,
  mapAcpPlanEntries,
  mapTeamTasks,
  normalizeTaskStatus,
  SUBAGENT_STATUS_COLORS,
} from '@/renderer/components/agent/subagent/subagentStatus';

describe('normalizeTaskStatus', () => {
  it('keeps every known status', () => {
    expect(normalizeTaskStatus('pending')).toBe('pending');
    expect(normalizeTaskStatus('in_progress')).toBe('in_progress');
    expect(normalizeTaskStatus('completed')).toBe('completed');
    expect(normalizeTaskStatus('deleted')).toBe('deleted');
  });

  it('falls back to pending for an unknown status', () => {
    expect(normalizeTaskStatus('weird')).toBe('pending');
    expect(normalizeTaskStatus(undefined)).toBe('pending');
  });
});

describe('mapTeamTasks', () => {
  it('maps subject to title and keeps the status vocabulary', () => {
    const view = mapTeamTasks([{ id: 't1', subject: '分析现有模块结构', status: 'in_progress' }]);
    expect(view).toEqual([{ id: 't1', title: '分析现有模块结构', status: 'in_progress', owner: undefined }]);
  });

  it('keeps the owner slot id as the owner', () => {
    const view = mapTeamTasks([{ id: 't1', subject: 'x', status: 'pending', owner: 'slot-7' }]);
    expect(view[0].owner).toBe('slot-7');
  });

  it('normalizes an unknown status to pending', () => {
    const view = mapTeamTasks([{ id: 't1', subject: 'x', status: 'weird' }]);
    expect(view[0].status).toBe('pending');
  });
});

describe('mapAcpPlanEntries', () => {
  it('maps plan entries onto the same view model as team tasks', () => {
    const view = mapAcpPlanEntries([
      { content: '分析现有模块结构', status: 'in_progress' },
      { content: '补充单元测试', status: 'pending' },
      { content: '重构数据层', status: 'completed' },
    ]);
    expect(view.map((task) => task.title)).toEqual(['分析现有模块结构', '补充单元测试', '重构数据层']);
    expect(view.map((task) => task.status)).toEqual(['in_progress', 'pending', 'completed']);
  });

  it('gives every entry a distinct id', () => {
    const view = mapAcpPlanEntries([
      { content: 'a', status: 'pending' },
      { content: 'b', status: 'pending' },
    ]);
    expect(view[0].id).not.toBe(view[1].id);
  });
});

describe('SUBAGENT_STATUS_COLORS', () => {
  it('matches the colors already used by TaskCard', () => {
    expect(SUBAGENT_STATUS_COLORS).toEqual({
      pending: 'gray',
      in_progress: 'arcoblue',
      completed: 'green',
      deleted: 'red',
    });
  });
});

describe('buildActiveAgents', () => {
  const slotWork = (state: string, slot_id = 'slot-1') => ({ slot_id, state });

  it('lists queued/paused/blocked agents as well as running ones', () => {
    const agents = buildActiveAgents(
      [
        slotWork('running', 'a'),
        slotWork('starting', 'b'),
        slotWork('queued', 'c'),
        slotWork('paused', 'd'),
        slotWork('blocked', 'e'),
      ],
      {}
    );
    expect(agents).toHaveLength(5);
  });

  it('ignores slots that are not working at all', () => {
    const agents = buildActiveAgents([slotWork('idle', 'a')], {});
    expect(agents).toHaveLength(0);
  });

  it('resolves the display name from the slot id map', () => {
    const agents = buildActiveAgents([slotWork('running', 'a')], { a: 'Researcher' });
    expect(agents[0].name).toBe('Researcher');
  });

  it('falls back to the slot id when no name is known', () => {
    const agents = buildActiveAgents([slotWork('running', 'a')], {});
    expect(agents[0].name).toBe('a');
  });
});

describe('countActive', () => {
  const agent = (state: string) => ({ slotId: 's', name: 'n', state: state as never });

  it('counts only starting and running', () => {
    expect(countActive([agent('running'), agent('starting'), agent('queued'), agent('paused'), agent('blocked')])).toBe(
      2
    );
  });

  it('counts nothing for an empty list', () => {
    expect(countActive([])).toBe(0);
  });
});

describe('completedRatio', () => {
  it('is the completed share of all tasks', () => {
    const tasks = mapAcpPlanEntries([
      { content: 'a', status: 'completed' },
      { content: 'b', status: 'completed' },
      { content: 'c', status: 'in_progress' },
      { content: 'd', status: 'pending' },
    ]);
    expect(completedRatio(tasks)).toBe(0.5);
  });

  it('is zero when there are no tasks', () => {
    expect(completedRatio([])).toBe(0);
  });
});
