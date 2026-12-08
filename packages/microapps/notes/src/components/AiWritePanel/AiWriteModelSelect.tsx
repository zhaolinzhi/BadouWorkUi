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
};

const AiWriteModelSelect: React.FC<AiWriteModelSelectProps> = ({
  groups,
  value,
  onChange,
  loading = false,
  error = null,
}) => {
  const { t } = useTranslation();

  const options: AiModelOption[] = groups.flatMap((group) => group.models);
  const selected = options.find((option) => option.id === value);

  const label = selected
    ? selected.modelName
    : loading
      ? t('settings.notesAiWriteModelLoading', { defaultValue: '模型加载中…' })
      : error
        ? t('settings.notesAiWriteModelUnavailable', { defaultValue: '暂无可用模型' })
        : t('settings.notesAiWriteModelUnavailable', { defaultValue: '暂无可用模型' });

  const disabled = loading || options.length === 0;

  return (
    <Dropdown
      trigger='click'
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
        aria-label={t('settings.notesAiWriteModelSelect', { defaultValue: '选择模型' })}
        title={label}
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
