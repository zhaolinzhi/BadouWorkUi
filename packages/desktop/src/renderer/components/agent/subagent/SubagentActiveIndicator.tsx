/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Popover, Tag } from '@arco-design/web-react';
import { Robot } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { SubagentActiveView } from './types';

type Props = {
  /** 全部在跑的 subagent（含排队/暂停/阻塞）。 */
  agents: SubagentActiveView[];
  /** 计入「活跃中 n」的数量——只有 starting/running 算数。 */
  activeCount: number;
};

/** 每个运行状态对应的 Tag 颜色。 */
const STATE_COLOR: Record<SubagentActiveView['state'], string> = {
  running: 'green',
  starting: 'arcoblue',
  queued: 'gray',
  paused: 'orange',
  blocked: 'red',
};

/**
 * 输入框上方的活跃智能体标签：「活跃中 n」，点击展开每个 subagent
 * 正在执行的任务与运行状态。普通（非 Team）会话恒为 0。
 */
const SubagentActiveIndicator: React.FC<Props> = ({ agents, activeCount }) => {
  const { t } = useTranslation();

  const panel = (
    <div className='flex flex-col gap-8px w-300px max-w-[80vw]'>
      <div className='text-13px font-medium text-t-primary'>
        {t('conversation.subagent.active.title', { defaultValue: 'Active agents' })}
      </div>
      {agents.length === 0 ? (
        <div className='text-12px text-t-secondary'>
          {t('conversation.subagent.active.empty', {
            defaultValue: 'No active subagents in this conversation',
          })}
        </div>
      ) : (
        <div className='flex flex-col gap-8px max-h-240px overflow-y-auto'>
          {agents.map((agent) => (
            <div key={agent.slotId} className='flex flex-col gap-2px'>
              <div className='flex items-center gap-8px'>
                <Robot theme='outline' size='13' fill='currentColor' className='text-t-secondary shrink-0' />
                <span className='flex-1 min-w-0 truncate text-12px text-t-primary' title={agent.name}>
                  {agent.name}
                </span>
                <Tag size='small' color={STATE_COLOR[agent.state]}>
                  {t(`conversation.subagent.active.state.${agent.state}`, { defaultValue: agent.state })}
                </Tag>
              </div>
              {agent.taskTitle && (
                <span className='pl-21px truncate text-11px text-t-secondary' title={agent.taskTitle}>
                  {agent.taskTitle}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <Popover content={panel} position='top' trigger='click' className='subagent-active-popover'>
      <div
        data-testid='subagent-active-summary'
        className='flex items-center gap-4px px-8px py-3px rd-full bg-fill-2 b-1 b-solid b-border-2 cursor-pointer text-12px text-t-primary'
      >
        <Robot theme='outline' size='13' fill='currentColor' className='text-t-secondary' />
        <span>
          {t('conversation.subagent.active.summary', {
            count: activeCount,
            defaultValue: '{{count}} active',
          })}
        </span>
      </div>
    </Popover>
  );
};

export default SubagentActiveIndicator;
