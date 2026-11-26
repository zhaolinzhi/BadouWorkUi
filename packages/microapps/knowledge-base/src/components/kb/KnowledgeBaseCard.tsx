/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { KnowledgeBaseItem } from '../../types';
import KnowledgeBaseAvatar from '../KnowledgeBaseAvatar';
import { interpolateI18n } from '../../utils/knowledgeBaseUtils';
import { AppIcon, MoreMenu } from '@aionui/ui';
import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './KnowledgeBaseCard.module.css';

type KnowledgeBaseCardProps = {
  item: KnowledgeBaseItem;
  /** 点击卡片打开详情。 */
  onOpen: (item: KnowledgeBaseItem) => void;
  onDelete?: (item: KnowledgeBaseItem) => void;
  /** 用该知识库发起问答。 */
  onStartChat: (item: KnowledgeBaseItem) => void;
  /** 只读(共享知识库):菜单里不提供打开/删除,只剩「问知识库」。 */
  readOnly?: boolean;
};

/**
 * 一张知识库卡片 —— 设计稿的 `.kb-card`:
 * 顶部(图标方块 + 可见范围 + 更多菜单)、名称、描述、底部(文档数 + 更新时间)。
 */
const KnowledgeBaseCard: React.FC<KnowledgeBaseCardProps> = ({
  item,
  onOpen,
  onDelete,
  onStartChat,
  readOnly = false,
}) => {
  const { t } = useTranslation();
  const canDelete = !readOnly && item.source !== 'builtin';

  const menuItems = [
    {
      /*
       * 「问知识库」—— 进微应用内的问答页。
       *
       * 文案与问答页标题共用一个词条(`knowledgeBaseAskTitle`),菜单和页面
       * 说的是同一件事,不会出现「菜单叫对话、页面叫问知识库」的割裂。
       * 不带图标 —— 菜单项靠文字说明,图标在这里只是噪声。
       */
      key: 'chat',
      label: t('settings.knowledgeBaseAskTitle', { defaultValue: '问知识库' }),
      testId: `kb-menu-chat-${item.id}`,
    },
    ...(readOnly
      ? []
      : [
          {
            /*
             * 「打开知识库」—— 跟点卡片一样，进应用内的文档列表。
             *
             * 早先这里是「编辑」，跳的是厂商后台的编辑页（会拉起浏览器窗口）。
             * 首页的入口应该是看文档，而不是跳去外部改配置。
             */
            key: 'open',
            label: t('settings.knowledgeBaseOpen', { defaultValue: '打开知识库' }),
            testId: `kb-menu-open-${item.id}`,
          },
        ]),
    ...(canDelete
      ? [
          {
            key: 'delete',
            label: t('common.delete', { defaultValue: '删除' }),
            icon: <AppIcon name='delete' size={14} />,
            danger: true,
            testId: `kb-menu-delete-${item.id}`,
          },
        ]
      : []),
  ];

  const scopeText = item.isShared
    ? t('settings.knowledgeBaseTeamShared', { defaultValue: '团队共享' })
    : t('settings.knowledgeBasePrivateOnly', { defaultValue: '仅自己可见' });

  /*
   * 菜单弹层挂在 document.body 上,但 React 的事件是沿**组件树**冒泡的 ——
   * 点弹层里的菜单项,事件照样会冒到卡片上,把「打开知识库」也一起触发。
   * 这里按 DOM 位置把弹层里的点击挡掉。
   */
  const handleCardClick = (event: React.MouseEvent<HTMLElement>) => {
    const target = event.target;
    if (target instanceof Element && target.closest('.arco-dropdown, .arco-menu')) return;
    onOpen(item);
  };

  return (
    <article
      data-testid={`kb-card-${item.id}`}
      className={styles.card}
      role='button'
      tabIndex={0}
      aria-label={item.name}
      onClick={handleCardClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(item);
        }
      }}
    >
      <div className={styles.top}>
        <KnowledgeBaseAvatar knowledgeBase={item} size={32} />
        <div className={styles.range}>
          <span className={styles.scope}>
            <AppIcon name={item.isShared ? 'peoples' : 'lock'} size={16} className={styles.scopeIcon} />
            {scopeText}
          </span>
          <MoreMenu
            items={menuItems}
            label={t('common.more', { defaultValue: 'More' })}
            onClick={(event) => event.stopPropagation()}
            onSelect={(key) => {
              if (key === 'chat') onStartChat(item);
              if (key === 'open') onOpen(item);
              if (key === 'delete') onDelete?.(item);
            }}
            className={styles.moreButton}
            data-testid={`btn-kb-more-${item.id}`}
          />
        </div>
      </div>

      <h2 className={styles.name}>{item.name}</h2>
      <p className={styles.description}>{item.description || ''}</p>

      <footer className={styles.footer}>
        <span className={styles.footerItem}>
          {interpolateI18n(
            t('settings.knowledgeBaseDocsCount', { count: item.documentCount ?? 0, defaultValue: '{{count}} 份文档' }),
            { count: item.documentCount ?? 0 }
          )}
        </span>
        {item.updatedAt ? (
          <span className={styles.footerItem}>
            {interpolateI18n(t('settings.knowledgeBaseUpdatedAt', { defaultValue: '更新于 {{date}}' }), {
              date: item.updatedAt,
            })}
          </span>
        ) : null}
      </footer>
    </article>
  );
};

export default KnowledgeBaseCard;
