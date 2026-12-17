/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Input } from '@arco-design/web-react';
import { Search } from '@icon-park/react';
import React from 'react';
import type { FileSearchHit } from '../../core/types';
import { useLabels } from '../../i18n/useLabels';
import styles from './FileTreeSearch.module.css';

export type FileTreeSearchProps<NodeRef = unknown> = {
  /** 输入变化时回调。空串表示清空搜索 */
  onSearch: (query: string) => void;
  searching?: boolean;
  hits?: FileSearchHit<NodeRef>[];
  /** 命中被点选 */
  onPick?: (hit: FileSearchHit<NodeRef>) => void;
  className?: string;
};

/**
 * 树上的文件名搜索框。
 *
 * 输入框自己持有当前输入值，`onSearch` 每次输入变化都回调一次（空串表示
 * 清空搜索）——搜索是**边打边搜**的，宿主拿到 query 后自行决定要不要节流。
 *
 * 命中列表由宿主喂进来：包内不认识 `NodeRef`，无法自己判断命中项该怎么
 * 定位到树里。宿主把 `hits` 传进来，用户点中某条时通过 `onPick` 回调。
 */
export const FileTreeSearch = <NodeRef,>({
  onSearch,
  searching = false,
  hits = [],
  onPick,
  className,
}: FileTreeSearchProps<NodeRef>) => {
  const labels = useLabels();
  const [value, setValue] = React.useState('');

  return (
    <div className={[styles.root, className].filter(Boolean).join(' ')}>
      <Input
        className={styles.input}
        value={value}
        allowClear
        size='small'
        placeholder={labels.searchPlaceholder}
        prefix={<Search theme='outline' size='14' />}
        onChange={(next) => {
          setValue(next);
          onSearch(next);
        }}
      />
      {searching && <div className={styles.status}>{labels.searchSearching}</div>}
      {!searching && value.trim() !== '' && hits.length === 0 && (
        <div className={styles.status}>{labels.searchEmpty}</div>
      )}
      {hits.length > 0 && (
        <ul className={styles.hits} data-testid='file-search-hits'>
          {hits.map((hit) => (
            <li
              key={String(hit.ref)}
              className={styles.hit}
              data-testid={`file-search-hit-${String(hit.ref)}`}
              onClick={() => onPick?.(hit)}
            >
              <span className={styles.hitName}>{hit.name}</span>
              {hit.detail && <span className={styles.hitDetail}>{hit.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
