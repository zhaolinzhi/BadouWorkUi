/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Popover } from '@arco-design/web-react';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useContextUsage } from '@/renderer/hooks/context/ContextUsageContext';
import { formatCostAmount, formatTokenCount } from './ContextUsageIndicator';
import { RuntimeSelectorLoadingIndicator } from './RuntimeSelectorPill';

/**
 * 会话头部的上下文占用 pill，紧挨模型选择器。
 *
 * 分母未知（context_limit <= 0）时只显示已用量——绝不用猜测的分母算百分比。
 * 用量未到达时显示转圈态。
 */
const ContextUsagePill: React.FC = () => {
  const { t } = useTranslation();
  const { tokenUsage, context_limit } = useContextUsage();

  const label = useMemo(() => {
    if (!tokenUsage) return '';
    const used = formatTokenCount(tokenUsage.total_tokens);
    if (context_limit <= 0) return used;
    return t('conversation.subagent.context.pill', {
      used,
      limit: formatTokenCount(context_limit, true),
      defaultValue: '{{used}} / {{limit}}',
    });
  }, [tokenUsage, context_limit, t]);

  if (!tokenUsage) {
    return (
      <div
        data-testid='context-usage-pill-loading'
        className='flex h-24px items-center gap-4px px-8px rd-full bg-fill-2 b-1 b-solid b-border-2'
        aria-label={t('conversation.subagent.context.loading', { defaultValue: 'Loading context usage' })}
      >
        <RuntimeSelectorLoadingIndicator />
      </div>
    );
  }

  const percentage = context_limit > 0 ? (tokenUsage.total_tokens / context_limit) * 100 : 0;
  const color = percentage > 90 ? 'rgb(var(--danger-6))' : percentage > 70 ? 'rgb(var(--warning-6))' : undefined;

  const details = (
    <div className='p-8px min-w-160px'>
      <div className='text-14px font-medium text-t-primary'>{label}</div>
      {tokenUsage.cost && (
        <div className='text-12px text-t-secondary mt-4px'>
          {t('conversation.contextUsage.sessionCost', { defaultValue: 'Session cost' })} ≈{' '}
          {formatCostAmount(tokenUsage.cost)}
        </div>
      )}
    </div>
  );

  return (
    <Popover content={details} position='bottom' trigger='hover'>
      <div
        data-testid='context-usage-pill'
        className='flex h-24px items-center gap-4px px-8px rd-full bg-fill-2 b-1 b-solid b-border-2 text-12px cursor-pointer'
        style={color ? { color } : undefined}
      >
        <span>{label}</span>
      </div>
    </Popover>
  );
};

export default ContextUsagePill;
