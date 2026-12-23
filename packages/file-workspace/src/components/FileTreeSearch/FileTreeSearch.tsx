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
  /**
   * 节点身份 → 字符串 id。
   *
   * 默认 `String(ref)`，**对对象型 ref 是错的**（`[object Object]`）——所有命中
   * 会拿到同一个 React key。宿主用对象型身份时必须传自己的 id 函数，且要与
   * `FileTree` / `FilePreviewPanel` 用的是同一个。
   */
  idOf?: (ref: NodeRef) => string;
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
  idOf,
  className,
}: FileTreeSearchProps<NodeRef>) => {
  const labels = useLabels();
  const [value, setValue] = React.useState('');
  /** 宿主没给 idOf 时退到 `String(ref)`——与 `FileTree` 的默认值一致。 */
  const nodeIdOf = idOf ?? ((ref: NodeRef) => String(ref));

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
              key={nodeIdOf(hit.ref)}
              className={styles.hit}
              data-testid={`file-search-hit-${nodeIdOf(hit.ref)}`}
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
