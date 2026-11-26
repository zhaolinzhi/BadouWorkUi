/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 问知识库页的「检索方式」选择器 —— 设计稿 composer 工具条上「授权模式」的位置，
 * 但语义换成了检索方式（对应请求参数 `searchType`）。
 *
 * 三个选项是写死的（后端只认这三个值），所以不像模型选择器那样去拉接口：
 *   1 语义检索 / 2 全文检索 / 3 混合检索
 *
 * 结构与模型选择器一致：触发按钮（图标 + 当前项 + 下拉箭头）+ Arco Dropdown 菜单。
 */

import { AppIcon } from '@aionui/ui';
import { Button, Dropdown, Menu } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './KnowledgeBaseSearchTypeSelect.module.css';

/** 检索方式的取值 —— 与后端 `searchType` 参数一一对应。 */
export const KB_SEARCH_TYPES = ['1', '2', '3'] as const;

export type KbSearchType = (typeof KB_SEARCH_TYPES)[number];

export type KnowledgeBaseSearchTypeSelectProps = {
  /** 当前选中的检索方式。 */
  value: KbSearchType;
  /** 选中变化。 */
  onChange: (searchType: KbSearchType) => void;
};

const KnowledgeBaseSearchTypeSelect: React.FC<KnowledgeBaseSearchTypeSelectProps> = ({ value, onChange }) => {
  const { t } = useTranslation();

  /** 选项文案 —— 走 i18n，键名固定。 */
  const labelOf = (searchType: KbSearchType): string => {
    switch (searchType) {
      case '2':
        return t('settings.knowledgeBaseSearchTypeFullText', { defaultValue: '全文检索' });
      case '3':
        return t('settings.knowledgeBaseSearchTypeHybrid', { defaultValue: '混合检索' });
      default:
        return t('settings.knowledgeBaseSearchTypeSemantic', { defaultValue: '语义检索' });
    }
  };

  return (
    <Dropdown
      trigger='click'
      droplist={
        <Menu
          // 类名用于把「选中项是蓝字」这条样式限定在这个下拉里（见同名 CSS Module）。
          className='kb-search-type-menu'
          selectedKeys={[value]}
          onClickMenuItem={(key) => onChange(String(key) as KbSearchType)}
        >
          {KB_SEARCH_TYPES.map((searchType) => (
            <Menu.Item key={searchType} data-testid={`kb-search-type-option-${searchType}`}>
              {labelOf(searchType)}
            </Menu.Item>
          ))}
        </Menu>
      }
    >
      <Button
        type='text'
        className={styles.trigger}
        aria-label={t('settings.knowledgeBaseSearchTypeSelect', { defaultValue: '检索方式' })}
        title={labelOf(value)}
        data-testid='kb-search-type-select'
      >
        <AppIcon name='search' size={14} className={styles.icon} />
        <span className={styles.label} data-testid='kb-search-type-label'>
          {labelOf(value)}
        </span>
        <AppIcon name='down' size={12} className={styles.chevron} />
      </Button>
    </Dropdown>
  );
};

export default KnowledgeBaseSearchTypeSelect;
