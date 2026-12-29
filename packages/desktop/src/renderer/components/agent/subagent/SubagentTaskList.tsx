/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Popover, Progress, Tag } from '@arco-design/web-react';
import { ListView } from '@icon-park/react';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { completedRatio, SUBAGENT_STATUS_COLORS } from './subagentStatus';
import type { SubagentTaskView } from './types';

type Props = {
  tasks: SubagentTaskView[];
  /** 进行中的任务数。 */
  runningCount: number;
  /** 任务总数。 */
  totalCount: number;
};

/** 每个状态对应的行首圆点颜色——与 Tag 颜色一起表达任务状态。 */
const STATUS_DOT: Record<SubagentTaskView['status'], string> = {
  pending: 'rgba(201,205,212,1)',
  in_progress: 'rgb(var(--primary-6))',
  completed: '#00B42A',
  failed: 'rgb(var(--danger-6))',
  deleted: 'rgb(var(--danger-6))',
};

/**
 * 输入框上方的任务清单标签：「处理中 x / 总数 y」，点击展开逐条明细。
 * 没有任务时不渲染任何东西——不占位、不显示「0 / 0」。
 */
const SubagentTaskList: React.FC<Props> = ({ tasks, runningCount, totalCount }) => {
  const { t } = useTranslation();
  // Task rows are short titles by design; the parent agent's full instruction
  // is shown on demand, so a long delegation never bloats the breakdown.
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  if (tasks.length === 0) return null;

  const completedCount = tasks.filter((task) => task.status === 'completed').length;
  const percent = Math.round(completedRatio(tasks) * 100);

  const panel = (
    <div className='flex flex-col gap-8px w-300px max-w-[80vw]'>
      <div className='text-13px font-medium text-t-primary'>
        {t('conversation.subagent.taskList.title', { defaultValue: 'Task breakdown' })}
      </div>
      <div className='flex flex-col gap-6px max-h-240px overflow-y-auto'>
        {tasks.map((task) => {
          const expanded = expandedTaskId === task.id;
          const hasDetail = Boolean(task.detail);
          return (
            <div key={task.id} className='flex flex-col gap-2px'>
              <button
                type='button'
                data-testid={`subagent-task-row-${task.id}`}
                className={
                  'flex items-center gap-8px rounded-4px px-4px py-2px text-left cursor-pointer hover:bg-fill-2' +
                  (hasDetail ? '' : ' cursor-default')
                }
                onClick={hasDetail ? () => setExpandedTaskId(expanded ? null : task.id) : undefined}
                aria-expanded={hasDetail ? expanded : undefined}
              >
                <span
                  className='inline-block w-8px h-8px rounded-full shrink-0'
                  style={{ backgroundColor: STATUS_DOT[task.status] }}
                />
                <span className='flex-1 min-w-0 truncate text-12px text-t-primary' title={task.title}>
                  {task.title}
                </span>
                <Tag size='small' color={SUBAGENT_STATUS_COLORS[task.status]}>
                  {t(`conversation.subagent.status.${task.status}`, { defaultValue: task.status })}
                </Tag>
              </button>
              {expanded && task.detail && (
                <div
                  data-testid={`subagent-task-detail-${task.id}`}
                  className='max-h-96px overflow-y-auto pl-21px text-11px text-t-secondary whitespace-pre-wrap break-words'
                >
                  {task.detail}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className='text-12px text-t-secondary'>
        {t('conversation.subagent.taskList.progress', {
          completed: completedCount,
          total: totalCount,
          percent,
          defaultValue: 'Progress {{completed}} / {{total}} · {{percent}}%',
        })}
      </div>
      <Progress percent={percent} showText={false} size='small' />
    </div>
  );

  return (
    <Popover content={panel} position='top' trigger='click' className='subagent-task-list-popover'>
      <div
        data-testid='subagent-task-list-summary'
        className='flex items-center gap-4px px-8px py-3px rd-full bg-fill-2 b-1 b-solid b-border-2 cursor-pointer text-12px text-t-primary'
      >
        <ListView theme='outline' size='13' fill='currentColor' className='text-t-secondary' />
        <span>
          {runningCount > 0
            ? t('conversation.subagent.taskList.summary', {
                completed: completedCount,
                running: runningCount,
                total: totalCount,
                defaultValue: 'Completed {{completed}} / {{total}} ({{running}} running)',
              })
            : // Nothing is running — drop the "0 running" tail instead of
              // showing a meaningless counter.
              t('conversation.subagent.taskList.summaryDone', {
                completed: completedCount,
                total: totalCount,
                defaultValue: 'Completed {{completed}} / {{total}}',
              })}
        </span>
      </div>
    </Popover>
  );
};

export default SubagentTaskList;
