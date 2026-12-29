/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Tooltip } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import RuntimeSelectorPill from '@/renderer/components/agent/RuntimeSelectorPill';

type SubagentToggleButtonProps = {
  /** Whether the subagent capability is on. */
  enabled: boolean;
  /** Show the loading state while a backend call is in flight. */
  busy?: boolean;
  /** Called when the user flips the switch. */
  onToggle: () => void;
  /** Tooltip text override (defaults to the enable/disable label). */
  title?: string;
};

/**
 * A toggle-switch glyph whose knob slides right and turns primary blue when on,
 * left and gray when off.
 */
const SubagentSwitchIcon: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const color = enabled ? 'var(--primary, #165dff)' : 'var(--text-secondary, #454d5f)';
  return (
    <svg width='22' height='22' viewBox='0 0 16 16' fill='none' aria-hidden='true' className='shrink-0'>
      <rect x='1.25' y='3.75' width='13.5' height='8.5' rx='4.25' stroke={color} strokeWidth='1.5' />
      <circle cx={enabled ? 10.75 : 5.25} cy='8' r='2.5' fill={color} />
    </svg>
  );
};

/**
 * The subagent capability switch itself.
 *
 * Styled as a pill matching the neighbouring model / permission selectors
 * (`sendbox-model-btn`), with a switch glyph in front and a plain-word state
 * label — "子代理已开启" (green + bold) / "子代理已关闭" (gray).
 *
 * Shared by the conversation-scoped toggle (which reads and writes the
 * per-conversation state through the backend) and the guid page, where the
 * switch decides whether the conversation that is about to be created gets
 * the capability.
 */
export const SubagentToggleButton: React.FC<SubagentToggleButtonProps> = ({ enabled, busy, onToggle, title }) => {
  const { t } = useTranslation();
  const tooltip =
    title ??
    t(enabled ? 'agent.subagent.disable' : 'agent.subagent.enable', {
      defaultValue: enabled ? 'Disable subagents' : 'Enable subagents',
    });
  const statusLabel = t(enabled ? 'agent.subagent.statusOn' : 'agent.subagent.statusOff', {
    defaultValue: enabled ? 'Subagents enabled' : 'Subagents disabled',
  });

  return (
    <Tooltip content={tooltip}>
      <RuntimeSelectorPill
        testId='subagent-toggle'
        className={`sendbox-model-btn subagent-toggle-pill${enabled ? ' subagent-toggle-pill--on' : ''}`}
        aria-pressed={enabled}
        aria-label={tooltip}
        leading={<SubagentSwitchIcon enabled={enabled} />}
        label={statusLabel}
        loading={busy}
        onClick={onToggle}
      />
    </Tooltip>
  );
};

export default SubagentToggleButton;
