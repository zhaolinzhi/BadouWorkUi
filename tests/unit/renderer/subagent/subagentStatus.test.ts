import { describe, expect, it } from 'vitest';
import {
  buildActiveAgents,
  completedRatio,
  countActive,
  mapAcpPlanEntries,
  mapSubagentRoster,
  mapSubagentRosterTasks,
  mapTeamTasks,
  normalizeTaskStatus,
  SUBAGENT_STATUS_COLORS,
} from '@/renderer/components/agent/subagent/subagentStatus';

describe('normalizeTaskStatus', () => {
  it('keeps every known status', () => {
    expect(normalizeTaskStatus('pending')).toBe('pending');
    expect(normalizeTaskStatus('in_progress')).toBe('in_progress');
    expect(normalizeTaskStatus('completed')).toBe('completed');
    expect(normalizeTaskStatus('failed')).toBe('failed');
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
      failed: 'red',
      deleted: 'red',
    });
  });
});

describe('mapSubagentRosterTasks', () => {
  const item = (status: string, overrides: Record<string, unknown> = {}) => ({
    subagent_id: 's1',
    name: 'probe-writer',
    task: '写入 /tmp/demo.txt',
    status,
    ...overrides,
  });

  it('maps the roster lifecycle onto the progress pill vocabulary', () => {
    expect(mapSubagentRosterTasks([item('starting')])[0].status).toBe('pending');
    expect(mapSubagentRosterTasks([item('running')])[0].status).toBe('in_progress');
    expect(mapSubagentRosterTasks([item('completed')])[0].status).toBe('completed');
    expect(mapSubagentRosterTasks([item('failed')])[0].status).toBe('failed');
    expect(mapSubagentRosterTasks([item('cancelled')])[0].status).toBe('deleted');
  });

  it('uses the task text as the title, falling back to the name', () => {
    expect(mapSubagentRosterTasks([item('running')])[0].title).toBe('写入 /tmp/demo.txt');
    expect(mapSubagentRosterTasks([item('running', { task: '' })])[0].title).toBe('probe-writer');
  });

  it('truncates a long task text into a short title and keeps the full text in detail', () => {
    const long = `请派一个子任务去 /tmp/demo.txt 写入一行文字 ok，写完之后用 Read 工具再读一遍确认文件内容确实只有一行 ok 没有其他多余内容，最后把校验结果转述给我\n\n要求：只写这一行内容，不要添加其他内容。`;
    const view = mapSubagentRosterTasks([item('running', { task: long })])[0];
    expect(view.title.length).toBeLessThanOrEqual(41); // 40 chars + ellipsis
    expect(view.title.endsWith('…')).toBe(true);
    expect(view.detail).toBe(long);
  });

  it('uses the first line as the title for multi-line task text', () => {
    const multi = '第一行标题\n第二行详细说明';
    const view = mapSubagentRosterTasks([item('running', { task: multi })])[0];
    expect(view.title).toBe('第一行标题');
    expect(view.detail).toBe(multi);
  });

  it('omits the detail when the title already is the full text', () => {
    const view = mapSubagentRosterTasks([item('running', { task: '短任务' })])[0];
    expect(view.detail).toBeUndefined();
  });

  it('prefers the agent-provided title over the task text', () => {
    const longTask = '请派一个子任务去 /tmp/demo.txt 写入一行文字 ok，写完之后用 Read 工具再读一遍确认';
    const view = mapSubagentRosterTasks([item('running', { title: '写文件并校验', task: longTask })])[0];
    expect(view.title).toBe('写文件并校验');
    expect(view.detail).toBe(longTask);
  });

  it('ignores a blank provided title', () => {
    const view = mapSubagentRosterTasks([item('running', { title: '   ', task: '短任务' })])[0];
    expect(view.title).toBe('短任务');
  });

  it('degrades an unknown roster status to pending', () => {
    expect(mapSubagentRosterTasks([item('weird')])[0].status).toBe('pending');
  });
});

describe('mapSubagentRoster', () => {
  it('drops terminal states from the active list', () => {
    const roster = [
      { subagent_id: 'a', name: 'a', task: 't', status: 'running' },
      { subagent_id: 'b', name: 'b', task: 't', status: 'completed' },
      { subagent_id: 'c', name: 'c', task: 't', status: 'failed' },
    ];
    const agents = mapSubagentRoster(roster);
    expect(agents.map((agent) => agent.slotId)).toEqual(['a', 'c']);
    expect(agents[1].state).toBe('blocked');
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
