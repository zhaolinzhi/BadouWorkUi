/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」的模型选择器 —— 输入框工具条上的「当前模型 ∨」。
 *
 * 结构与问知识库的模型选择器一致：触发按钮（图标 + 模型名 + 箭头）+
 * Arco Dropdown 菜单，菜单按服务商分组。两个入口看到同一批模型 ——
 * 数据源是共享层的 `buildAiModelGroups`。
 */

import type { AiModelGroup, AiModelOption } from '@aionui/ui';
import { AppIcon } from '@aionui/ui';
import { Button, Dropdown, Menu } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './AiWriteModelSelect.module.css';

export type AiWriteModelSelectProps = {
  /** 按服务商分组的模型。 */
  groups: AiModelGroup[];
  /** 当前选中的模型 id（`providerId::model`）。 */
  value: string;
  /** 选中变化。 */
  onChange: (modelId: string) => void;
  /** 列表还在加载。 */
  loading?: boolean;
  /** 加载失败。 */
  error?: string | null;
  /**
   * 会话已存在 —— 模型在建会话那一刻就定下了，换不掉。
   * 置 true 时下拉禁用，title 说明原因。
   */
  locked?: boolean;
};

const AiWriteModelSelect: React.FC<AiWriteModelSelectProps> = ({
  groups,
  value,
  onChange,
  loading = false,
  error = null,
  locked = false,
}) => {
  const { t } = useTranslation();

  const options: AiModelOption[] = groups.flatMap((group) => group.models);
  const selected = options.find((option) => option.id === value);

  const label = selected
    ? selected.modelName
    : loading
      ? t('settings.notesAiWriteModelLoading', { defaultValue: '模型加载中…' })
      : error
        ? t('settings.notesAiWriteModelFailed', { defaultValue: '模型列表加载失败' })
        : t('settings.notesAiWriteModelUnavailable', { defaultValue: '暂无可用模型' });

  const disabled = locked || loading || options.length === 0;

  /* 锁定时的说明优先 —— 用户要知道「为什么点不动」。 */
  const lockHint = t('settings.notesAiWriteModelLocked', {
    defaultValue: '模型在会话创建后不可切换，新建会话后可改',
  });
  const triggerTitle = locked ? lockHint : label;

  return (
    <Dropdown
      trigger='click'
      /*
       * 锁定时**下拉本身也要禁用** —— 只把触发按钮设成 disabled 是不够的：
       * Arco 的 Dropdown 不知道触发按钮已经禁用了，点击照样能把菜单弹出来、
       * 照样能切换模型（只是按钮看起来是灰的）。于是「看着禁用、其实能改」。
       */
      disabled={disabled}
      droplist={
        <Menu selectedKeys={value ? [value] : []} onClickMenuItem={(key) => onChange(String(key))}>
          {groups.map((group) => (
            <Menu.ItemGroup key={group.key} title={group.title}>
              {group.models.map((option) => (
                <Menu.Item key={option.id} data-testid={`notes-ai-model-option-${option.id}`}>
                  {option.modelName}
                </Menu.Item>
              ))}
            </Menu.ItemGroup>
          ))}
        </Menu>
      }
    >
      <Button
        type='text'
        className={styles.trigger}
        disabled={disabled}
        /*
         * 锁定时把无障碍名称也换成原因 —— 读屏软件多半不播报 `title`，
         * 只播报 `aria-label`。
         */
        aria-label={locked ? lockHint : t('settings.notesAiWriteModelSelect', { defaultValue: '选择模型' })}
        title={triggerTitle}
        data-testid='notes-ai-model-select'
      >
        <AppIcon name='model-selector' size={14} className={styles.icon} />
        <span className={styles.label} data-testid='notes-ai-model-select-label'>
          {label}
        </span>
        <AppIcon name='down' size={12} className={styles.chevron} />
      </Button>
    </Dropdown>
  );
};

export default AiWriteModelSelect;
