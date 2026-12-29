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
  /**
   * 命中被点选。
   *
   * 返回 promise 也可以：宿主常在定位（展开祖先链）之后再打开预览，那是异步的。
   * **包不接住这个 promise** —— 它是 fire-and-forget，reject 会变成 unhandled
   * rejection。宿主自己保证不抛（或自己 `.catch`）。
   */
  onPick?: (hit: FileSearchHit<NodeRef>) => void | Promise<void>;
  /**
   * 命中行的附加动作（宿主自绘，如「加入聊天」）。
   *
   * 渲染在命中行**内部**、名字与路径之后——`.hit` 是纵向 flex，所以视觉上它落在
   * **命中行的下方**（不是右侧）。宿主按「右侧」设计会对不上。
   *
   * 插槽里的点击**不会顺带触发 `onPick`**：包对插槽做了 `stopPropagation`。
   * 宿主自己管动作的语义（包不认识「加入聊天」是什么）。
   */
  renderHitActions?: (hit: FileSearchHit<NodeRef>) => React.ReactNode;
  /**
   * 节点身份 → 字符串 id。
   *
   * 默认 `String(ref)`，**对对象型 ref 是错的**（`[object Object]`）——所有命中
   * 会拿到同一个 React key。宿主用对象型身份时必须传自己的 id 函数，且要与
   * `FileTree` / `FilePreviewPanel` 用的是同一个。
   */
  idOf?: (ref: NodeRef) => string;
  /**
   * 受控的输入值。给了它，输入框的值由宿主决定 —— 宿主可以在「点中命中后」
   * 清空搜索框（否则结果列表一直盖着已定位的树）。
   *
   * 不给则组件自持输入值（现在的行为）。
   */
  value?: string;
  /** 输入变化时回调（受控模式）。 */
  onValueChange?: (value: string) => void;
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
  renderHitActions,
  idOf,
  value,
  onValueChange,
  className,
}: FileTreeSearchProps<NodeRef>) => {
  const labels = useLabels();
  const [innerValue, setInnerValue] = React.useState('');
  /**
   * 受控优先：宿主给了 `value` 就以它为准，没给才用组件自持的值。
   *
   * 宿主点中命中后要清空搜索框（否则结果列表一直盖着已定位的树），唯一的
   * 办法就是让宿主能写回输入值 —— 自持模式没有这条通路。
   */
  const isControlled = value !== undefined;
  const currentValue = isControlled ? value : innerValue;
  /** 宿主没给 idOf 时退到 `String(ref)`——与 `FileTree` 的默认值一致。 */
  const nodeIdOf = idOf ?? ((ref: NodeRef) => String(ref));
  /**
   * 宿主说命中被上限截断了。
   *
   * 判据是「有任意一条命中带着 `limitReached`」，而不是「每条都带」：截断是
   * 整份结果的事，宿主给哪条打这个标记并不重要。包内**不猜**截断阈值，N 只取
   * 当前实际渲染的条数。
   */
  const limitReached = hits.some((hit) => hit.limitReached);

  return (
    <div className={[styles.root, className].filter(Boolean).join(' ')}>
      <Input
        className={styles.input}
        value={currentValue}
        allowClear
        size='small'
        placeholder={labels.searchPlaceholder}
        prefix={<Search theme='outline' size='14' />}
        onChange={(next) => {
          // 受控模式下不写内部 state —— 写也没用（渲染时以 `value` 为准），
          // 只会让「宿主没回写」这个错误看起来像生效了。
          if (!isControlled) setInnerValue(next);
          onValueChange?.(next);
          onSearch(next);
        }}
      />
      {searching && <div className={styles.status}>{labels.searchSearching}</div>}
      {!searching && currentValue.trim() !== '' && hits.length === 0 && (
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
              {/*
                标题行：图标 + 名字横向排在一起。

                `.hit` 是纵向 flex，直接把图标当兄弟节点会落在名字**上面**
                （另起一行）——而桌面命中行是「[图标] [名字 45%]」横向。所以
                这里把图标与名字收进一个横向的 `.hitTitle`，路径与动作仍在下方。
              */}
              <span className={styles.hitTitle}>
                {hit.icon ? <span className={styles.hitIcon}>{hit.icon}</span> : null}
                <span className={styles.hitName}>{hit.name}</span>
              </span>
              {hit.detail && <span className={styles.hitDetail}>{hit.detail}</span>}
              {renderHitActions && (
                // 插槽内容包一层并截断冒泡：不截的话宿主的动作按钮会连命中行
                // 的 onPick 一起触发（「加入聊天」顺带把文件定位了），而这两件事
                // 在宿主那边是互斥的语义。
                //
                // 纵向 flex 的一个孩子 → 视觉上落在名字与路径**下方**。
                <span
                  className={styles.hitActions}
                  data-testid={`file-search-hit-actions-${nodeIdOf(hit.ref)}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {renderHitActions(hit)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {limitReached && (
        <div className={styles.status} data-testid='file-search-limit'>
          {labels.searchLimitReached.replace('{{count}}', String(hits.length))}
        </div>
      )}
    </div>
  );
};
