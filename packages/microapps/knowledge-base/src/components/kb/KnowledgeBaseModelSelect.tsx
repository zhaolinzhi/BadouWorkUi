/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 问知识库页的模型选择器 —— 设计稿 composer 工具条上的「默认模型 ∨」。
 *
 * 结构：一个触发按钮（图标 + 当前模型名 + 下拉箭头）+ Arco Dropdown 菜单。
 *
 * 菜单按服务商分组（分组标题 = 服务商名，条目 = 模型名）—— 与 AI 会话的
 * 模型选择器一致：两个入口看到同一批模型、同样的分组。
 */

import type { AiModelGroup, AiModelOption } from '@aionui/ui';
import { AppIcon } from '@aionui/ui';
import { Button, Dropdown, Menu } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './KnowledgeBaseModelSelect.module.css';

export type KnowledgeBaseModelSelectProps = {
  /** 按服务商分组的模型。 */
  groups: AiModelGroup[];
  /** 当前选中的模型 id。 */
  value: string;
  /** 选中变化。 */
  onChange: (modelId: string) => void;
  /** 列表还在加载。 */
  loading?: boolean;
  /** 加载失败。 */
  error?: string | null;
};

const KnowledgeBaseModelSelect: React.FC<KnowledgeBaseModelSelectProps> = ({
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
      ? t('settings.knowledgeBaseModelLoading', { defaultValue: '模型加载中…' })
      : error
        ? t('settings.knowledgeBaseModelFailed', { defaultValue: '模型列表加载失败' })
        : t('settings.knowledgeBaseModelEmpty', { defaultValue: '暂无可用模型' });

  const disabled = loading || options.length === 0;

  return (
    <Dropdown
      trigger='click'
      droplist={
        <Menu selectedKeys={value ? [value] : []} onClickMenuItem={(key) => onChange(String(key))}>
          {groups.map((group) => (
            <Menu.ItemGroup key={group.key} title={group.title}>
              {group.models.map((option) => (
                <Menu.Item key={option.id} data-testid={`kb-model-option-${option.id}`}>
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
        aria-label={t('settings.knowledgeBaseModelSelect', { defaultValue: '选择模型' })}
        title={label}
        data-testid='kb-model-select'
      >
        <AppIcon name='model-selector' size={14} className={styles.icon} />
        <span className={styles.label} data-testid='kb-model-select-label'>
          {label}
        </span>
        <AppIcon name='down' size={12} className={styles.chevron} />
      </Button>
    </Dropdown>
  );
};

export default KnowledgeBaseModelSelect;
