/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库文档列表 —— 详情页与「问知识库」页共用的同一个组件。
 *
 * 为什么共用
 * ==========
 * 两个页面的列表来自同一个接口（`mdCode=view_knowledge_relevancy`）、同一套
 * 分页 / 搜索 / 排序参数，工具行也长得一样（内容计数 / 搜索 / 排序 / 添加资料）。
 * 各自写一遍等于把同一份逻辑维护两遍 —— 后端改字段时两处都要跟着改。
 *
 * 两个版式
 * =========
 * - `detail`：单行栅格（名称 / 类型 / 条数据 / 更新时间 / 创建时间 / 更多菜单）。
 * - `ask`：两行（文件图标 + 名称 / 类型 · N 条数据），对应设计稿的 `.kb-doc-choice`。
 *
 * 组件本身**不含业务弹窗**：上传 / 新建文本 / 重新解析 / 删除这些动作留在
 * 调用方，通过 `renderAddMaterial` / `renderRowMenu` 两个 slot 传进来。
 */

import type { KnowledgeBaseDocument } from '../types';
import type { DocumentSortOrder } from '../hooks/useKnowledgeBaseDocuments';
import DocumentFileIcon from './kb/DocumentFileIcon';
import { interpolateI18n } from '../utils/knowledgeBaseUtils';
import KnowledgeBaseEmptyState from './kb/KnowledgeBaseEmptyState';
import SortAscIcon from '../assets/svgs/file-sort-asc.svg?component';
import SortDescIcon from '../assets/svgs/file-sort-desc.svg?component';
import { AppIcon, AsyncBoundary } from '@aionui/ui';
import { Button, Input } from '@arco-design/web-react';
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './KnowledgeBaseDocumentList.module.css';

/** 版式：详情页的单行栅格 / 问答页的两行式。 */
export type KnowledgeBaseDocumentListVariant = 'detail' | 'ask';

export type KnowledgeBaseDocumentListProps = {
  /** 当前页的文档。 */
  documents: KnowledgeBaseDocument[];
  /** 服务端返回的总数（搜索时是过滤后的数量，不是全库数量）。 */
  total: number;
  loading: boolean;
  error: string | null;
  /** 搜索框里的即时值。 */
  keyword: string;
  /**
   * 当前**已作用到数据上**的搜索词（通常是防抖后的值）。
   *
   * 与 `keyword` 的区别：输入框里的即时值 vs 已经发过请求、列表真正按它过滤过的值。
   * 工具行的「内容 / 搜索结果」计数与空态标题必须按这个来判断 —— 否则用户敲下
   * 第一个字符的瞬间，标签就变成「搜索结果」，而列表还是未过滤的旧数据。
   *
   * 必填 —— 漏传应当由 TypeScript 拦下，而不是靠「默认值兜住」：默认回落
   * `keyword` 恰好就是问题行为的复现路径。
   */
  activeKeyword: string;
  onKeywordChange: (value: string) => void;
  /** 搜索框是否展开。 */
  searching: boolean;
  onSearchingChange: (value: boolean) => void;
  sortOrder: DocumentSortOrder;
  onToggleSort: () => void;
  variant: KnowledgeBaseDocumentListVariant;
  /** 还有没有下一页。 */
  hasMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  /** detail 变体：行尾「更多」菜单。 */
  renderRowMenu?: (doc: KnowledgeBaseDocument) => React.ReactNode;
  /** 工具行右侧「添加资料」入口（ask 变体不渲染）。 */
  renderAddMaterial?: () => React.ReactNode;
  /**
   * 空态主标题。**只在非搜索态生效** —— 搜索态一律用「暂无搜索结果」那套文案。
   */
  emptyTitle?: string;
  /**
   * 空态描述。**只在非搜索态生效** —— 搜索态一律用「试试其他关键词，或清除搜索。」。
   */
  emptyDescription?: string;
  /**
   * 空态操作按钮。**只在非搜索态生效** —— 搜索态不渲染按钮。
   */
  emptyAction?: React.ReactNode;
};

/**
 * 文档更新时间截到分钟显示（设计稿形如 `2025-08-29 12:18`）。
 *
 * 数据层保留接口原样字符串（`2026-11-17 15:09:47.0`），只在视图层格式化；
 * 兼容后端将来改成带 `T` 的 ISO 形式（`2026-11-17T15:09:47`）。
 */
const formatUpdatedAt = (value: string): string => value.replace('T', ' ').slice(0, 16);

const KnowledgeBaseDocumentList: React.FC<KnowledgeBaseDocumentListProps> = ({
  documents,
  total,
  loading,
  error,
  keyword,
  activeKeyword,
  onKeywordChange,
  searching,
  onSearchingChange,
  sortOrder,
  onToggleSort,
  variant,
  hasMore,
  onLoadMore,
  onRetry,
  renderRowMenu,
  renderAddMaterial,
  emptyTitle,
  emptyDescription,
  emptyAction,
}) => {
  const { t } = useTranslation();
  const isAsk = variant === 'ask';

  /*
   * 收起搜索 —— 清空搜索词并关掉搜索框。
   *
   * 对应设计稿的「清除搜索」按钮（`clear-search`：清空 + 收起）。
   * 只清词不收起的话，搜索框会一直占着工具行的位置，用户没法回到普通视图。
   */
  const closeSearch = useCallback(() => {
    onKeywordChange('');
    onSearchingChange(false);
  }, [onKeywordChange, onSearchingChange]);

  const sortLabel =
    sortOrder === 'desc'
      ? t('settings.knowledgeBaseDetailSortDesc', { defaultValue: '按创建时间排序（最新在前）' })
      : t('settings.knowledgeBaseDetailSortAsc', { defaultValue: '按创建时间排序（最早在前）' });

  /*
   * 计数标签与空态标题按「已作用到数据上的搜索词」判断，而不是输入框的即时值 ——
   * 否则用户敲下第一个字符的瞬间标签就变成「搜索结果」，而列表还是未过滤的旧数据。
   */
  const countLabel = activeKeyword
    ? t('settings.knowledgeBaseDetailSearchResults', { defaultValue: '搜索结果' })
    : t('settings.knowledgeBaseDetailContent', { defaultValue: '内容' });

  const renderRow = (doc: KnowledgeBaseDocument) => {
    if (isAsk) {
      return (
        <div key={doc.id} className={styles.askRow} data-testid={`kb-document-${doc.id}`}>
          <DocumentFileIcon name={doc.name} type={doc.type} size={36} className={styles.askRowIcon} />
          <span className={styles.askRowCopy}>
            <span className={styles.askRowName}>{doc.name}</span>
            <small className={styles.askRowMeta}>
              {doc.type} ·{' '}
              {interpolateI18n(
                t('settings.knowledgeBaseDetailRecords', { count: doc.records, defaultValue: '{{count}} 条数据' }),
                { count: doc.records }
              )}
            </small>
          </span>
        </div>
      );
    }
    return (
      <div key={doc.id} className={styles.row} data-testid={`kb-document-${doc.id}`}>
        <span className={styles.rowName}>
          <DocumentFileIcon name={doc.name} type={doc.type} size={28} className={styles.rowIcon} />
          <span className={styles.rowNameText}>{doc.name}</span>
        </span>
        <span className={styles.rowMeta}>{doc.type}</span>
        <span className={styles.rowMeta}>
          {interpolateI18n(
            t('settings.knowledgeBaseDetailRecords', { count: doc.records, defaultValue: '{{count}} 条数据' }),
            { count: doc.records }
          )}
        </span>
        <span className={styles.rowDate}>{formatUpdatedAt(doc.updatedAt)}</span>
        <span className={styles.rowCreated}>{doc.createdAt}</span>
        {renderRowMenu ? <span className={styles.rowMore}>{renderRowMenu(doc)}</span> : null}
      </div>
    );
  };

  return (
    <div className={styles.list} data-variant={variant} data-testid={`kb-doc-list-${variant}`}>
      <div className={styles.toolbar}>
        <span className={styles.toolbarTitle} data-testid='kb-doc-list-count'>
          {countLabel} ({total})
        </span>
        {searching ? (
          <div className={styles.search}>
            <AppIcon name='search' size={16} className={styles.searchIcon} />
            <Input
              value={keyword}
              // Arco 的 onChange 会带第二个参数（事件对象），这里只把值传出去 ——
              // 外部回调的契约就是「一个字符串」。
              onChange={(value) => onKeywordChange(value)}
              placeholder={t('settings.knowledgeBaseDetailSearchPlaceholder', { defaultValue: '搜索文件' })}
              onKeyDown={(event) => {
                // Esc 收起搜索 —— 与设计稿的「清除搜索」按钮同义。
                if (event.key === 'Escape') closeSearch();
              }}
              data-testid='kb-doc-list-search'
            />
            <Button
              type='text'
              className={styles.searchClose}
              onClick={closeSearch}
              aria-label={t('settings.knowledgeBaseClearSearch', { defaultValue: '清除搜索' })}
              title={t('settings.knowledgeBaseClearSearch', { defaultValue: '清除搜索' })}
              data-testid='kb-doc-list-search-close'
            >
              <AppIcon name='close-small' size={14} />
            </Button>
          </div>
        ) : (
          <Button
            type='text'
            className={styles.iconButton}
            onClick={() => onSearchingChange(true)}
            aria-label={t('settings.knowledgeBaseDetailSearchPlaceholder', { defaultValue: '搜索文件' })}
            data-testid='kb-doc-list-search-toggle'
          >
            <AppIcon name='search' size={16} />
          </Button>
        )}
        <Button
          type='text'
          className={styles.iconButton}
          onClick={onToggleSort}
          aria-label={sortLabel}
          title={sortLabel}
          data-testid='kb-doc-list-sort'
        >
          {/* 图标随排序方向变化：降序（最新在前）用降序图标，升序反之。 */}
          {sortOrder === 'desc' ? <SortDescIcon size={18} /> : <SortAscIcon size={18} />}
        </Button>
        {!isAsk && renderAddMaterial ? renderAddMaterial() : null}
      </div>

      <AsyncBoundary
        loading={loading && documents.length === 0}
        error={error}
        onRetry={onRetry}
        retryText={t('common.retry', { defaultValue: '重试' })}
        errorContent={
          <span data-testid='kb-doc-list-error'>
            {t('settings.knowledgeBaseDetailLoadFailed', { defaultValue: '加载文档失败' })}
          </span>
        }
        loadingContent={
          <div className={styles.loading} data-testid='kb-doc-list-loading'>
            {t('settings.knowledgeBaseDetailLoading', { defaultValue: '正在加载文档…' })}
          </div>
        }
        isEmpty={documents.length === 0}
        emptyContent={
          <div className={styles.emptyState}>
            <KnowledgeBaseEmptyState
              title={
                activeKeyword
                  ? t('settings.knowledgeBaseDetailNoResultsTitle', { defaultValue: '暂无搜索结果' })
                  : (emptyTitle ?? t('settings.knowledgeBaseDetailEmptyTitle', { defaultValue: '添加第一份文档' }))
              }
              description={
                activeKeyword
                  ? t('settings.knowledgeBaseNoResultsBody', { defaultValue: '试试其他关键词，或清除搜索。' })
                  : (emptyDescription ??
                    t('settings.knowledgeBaseDetailEmptyBody', {
                      defaultValue: '上传文档后，即可在这里集中管理和使用知识。',
                    }))
              }
              action={activeKeyword ? undefined : emptyAction}
            />
          </div>
        }
      >
        <div data-testid='kb-document-list'>{documents.map(renderRow)}</div>
      </AsyncBoundary>

      {documents.length > 0 ? (
        hasMore ? (
          <div className={styles.footer}>
            <Button
              type='secondary'
              className={styles.loadMore}
              loading={loading}
              onClick={onLoadMore}
              data-testid='kb-doc-list-load-more'
            >
              {t('settings.knowledgeBaseDetailLoadMore', { defaultValue: '加载更多' })}
              <span className={styles.loadMoreHint}>
                {interpolateI18n(
                  t('settings.knowledgeBaseDetailLoadMoreHint', {
                    loaded: documents.length,
                    total,
                    defaultValue: '已加载 {{loaded}} / 共 {{total}}',
                  }),
                  { loaded: documents.length, total }
                )}
              </span>
            </Button>
          </div>
        ) : (
          <div className={styles.end} data-testid='kb-doc-list-end'>
            {t('settings.knowledgeBaseDetailNoMore', { defaultValue: '没有更多内容了' })}
          </div>
        )
      ) : null}
    </div>
  );
};

export default KnowledgeBaseDocumentList;
