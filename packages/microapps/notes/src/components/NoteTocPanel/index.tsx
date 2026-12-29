/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 笔记「目录」—— 编辑区左侧的窄条 + 展开后的标题树面板。
 *
 * 两种形态、一个组件：
 *   - **窄条**（收起态）：一列竖排文字「目录」，**绝对定位悬浮在编辑区左上角**、
 *     压在正文之上（不占宽度）。点它展开。
 *     **没有标题时整条不渲染**（设计稿要求）。
 *   - **面板**（展开态）：260px 宽，顶部「目录 + 关闭」，下面是可折叠的标题树。
 *     面板是**挤占布局**的 flex 兄弟节点 —— 它展开时把正文往右推，不是盖在上面。
 *
 * 因此这个组件被 `NotesPage` 渲染在**两个不同的父节点**下：窄条的包含块是
 * `.editorContainer`（绝对定位，与「AI 帮写」按钮同一套），面板则退回列表与
 * 编辑区之间当普通 flex 兄弟。定位样式只落在 `.rail` 上，`.panel` 不含任何
 * `position`，两种挂载方式都成立。
 *
 * 标题从**已渲染的 DOM** 读（见 `outline.ts` 顶部的理由）；观察逻辑在
 * `useNoteOutline.ts`。这个文件只管渲染与点击。
 *
 * 交互契约：
 *   - 点条目 → 平滑滚动到那个标题 + 回调 `onSelect`；
 *   - 点折叠箭头 → **只**切换折叠，不滚动（所以箭头是独立按钮，不是条目的
 *     一部分）；
 *   - 无子条目的条目前面**留等宽的空白占位**，文字才与有箭头的那些左对齐。
 *
 * 文案一律走 `t('settings.*')`，`defaultValue` 用英文（与同微应用其余组件一致）。
 */
import { AppIcon, IconButton, cx } from '@aionui/ui';
import { Button } from '@arco-design/web-react';
import React, { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { hasChildrenOf, indentLevelOf, resolveActiveVisibleIndex, visibleOutlineItems } from './outline';
import { useNoteOutline } from './useNoteOutline';
import styles from './NoteTocPanel.module.css';

/**
 * 标题闪一下 —— 让用户看见「滚到的是这一段」。
 *
 * 类名是**普通类名**（不是 CSS Module 的哈希）：这个类要挂在 **Vditor 渲染的
 * 标题元素**上，而那个元素不在本组件的 DOM 里 —— CSS Module 的哈希类只在本组件
 * 的子树内有意义。样式规则写在 `NotesPage.module.css` 里（编辑器区的样式都在
 * 那里），用 `:global()` 选中。
 */
const FLASH_CLASS = 'notes-toc-flash';

/** 高亮持续多久（毫秒）。 */
const FLASH_DURATION_MS = 1200;

const flashHeading = (element: HTMLElement): void => {
  element.classList.add(FLASH_CLASS);
  window.setTimeout(() => element.classList.remove(FLASH_CLASS), FLASH_DURATION_MS);
};

export type NoteTocPanelProps = {
  /** 面板是否展开。 */
  open: boolean;
  /** 点窄条 —— 页面据此展开面板。 */
  onOpen: () => void;
  /** 点关闭按钮 —— 页面据此收起面板。 */
  onClose: () => void;
  /** 取编辑区根节点 —— 目录观察挂在它上面（没就绪时返回 null）。 */
  getRoot: () => HTMLElement | null;
  /** 点了某个条目 —— 页面可据此做额外的事（滚动本身在组件内部完成）。 */
  onSelect?: (id: string) => void;
};

const NoteTocPanel: React.FC<NoteTocPanelProps> = ({ open, onOpen, onClose, getRoot, onSelect }) => {
  const { t } = useTranslation();
  const { items, activeIndex, collapsedIds, toggleCollapsed, ready } = useNoteOutline({ getRoot });

  /*
   * 标题被删空时**把页面那边的展开态也收掉**。
   *
   * 只在组件里 `return null` 不够 —— 页面的 `tocOpen` 还是 true，用户下次随手
   * 敲个 `#` 标题，面板会自己弹回来（用户根本没点它）。
   *
   * **`ready` 是这里的判据，不能省**：面板是**按形态分别挂载**的（窄条一个
   * 实例、面板一个实例，见 `NotesPage`），面板实例每次展开都是全新挂载 ——
   * 它刚挂载那一刻目录**必然是空的**（`useNoteOutline` 的 state 初始为空，
   * 要等 effect 挂上 observer 才读到）。少了 `ready` 这个门槛，「刚挂载时的空」
   * 会被当成「标题被删空」→ 面板刚展开就自己收掉 → **点窄条毫无反应**。
   */
  const hasItems = items.length > 0;
  useEffect(() => {
    if (ready && !hasItems && open) onClose();
  }, [ready, hasItems, open, onClose]);

  // 折叠掉的子条目不渲染 —— 但**按原数组下标**算可见性（见 `visibleOutlineItems`）。
  const visible = useMemo(() => visibleOutlineItems(items, collapsedIds), [items, collapsedIds]);
  // 当前章节可能藏在折叠项下面 —— 高亮它最近的可见祖先，别让高亮落空。
  const activeVisibleIndex = useMemo(
    () => resolveActiveVisibleIndex(items, visible, activeIndex),
    [items, visible, activeIndex]
  );

  /**
   * 窄条与面板的显隐规则：
   *   - **收起态**：没有标题就**什么都不渲染**（设计稿要求；没正文也没目录可看）。
   *   - **展开态**：目录**还没读到**时先渲染出框架（马上就填上）—— 否则点窄条
   *     会看到「什么都没有」的一帧；读到过、确实一条标题都没有 → 上面那个
   *     effect 把展开态收掉，这里返回 null。
   */
  if (!open) {
    if (!hasItems) return null;
    /*
     * 窄条用 `notesTocTitle`（zh-CN「目录」/ en-US「Contents」），**不是**
     * `notesTocToggle`（zh-CN「展开目录」）—— 后者是为「挤占布局、把展开动作
     * 写进标签」的旧窄条设计的；现在窄条悬浮在正文左上角，与面板标题同词即可。
     * `notesTocToggle` 这个 key 仍留在 13 份语言文件里（删它要动 13 个文件，
     * 留着不用的代价只是一个多余 key）。
     */
    const label = t('settings.notesTocTitle', { defaultValue: 'Contents' });
    return (
      <Button
        type='text'
        className={styles.rail}
        onClick={onOpen}
        title={label}
        aria-label={label}
        data-testid='notes-toc-rail'
      >
        <span className={styles.railLabel}>{label}</span>
      </Button>
    );
  }

  // 读到过、确实没有标题 → 不渲染面板（上面那个 effect 会把展开态收掉）。
  if (!hasItems && ready) return null;

  return (
    <div className={styles.panel} data-testid='notes-toc-panel'>
      <div className={styles.heading}>
        <span className={styles.headingTitle}>{t('settings.notesTocTitle', { defaultValue: 'Contents' })}</span>
        <IconButton
          className={styles.closeButton}
          icon={<AppIcon name='close-small' size={16} />}
          label={t('settings.notesTocClose', { defaultValue: 'Hide contents' })}
          title={t('settings.notesTocClose', { defaultValue: 'Hide contents' })}
          onClick={onClose}
          size='small'
          data-testid='notes-toc-close'
        />
      </div>

      <nav className={styles.tree} aria-label={t('settings.notesTocTitle', { defaultValue: 'Contents' })}>
        {/*
         * 只渲染**可见**条目 —— 被折叠项的子条目要藏起来。
         *
         * 可见性按**原数组下标**算，不是在过滤后的数组上重算 —— 否则缩进与
         * 「有无子条目」都会因为中间少了几条而算错。
         */}
        {visible.map(({ item, index }) => {
          const collapsible = hasChildrenOf(items, index);
          const collapsed = collapsedIds.includes(item.id);
          const active = index === activeVisibleIndex;
          return (
            <div
              key={item.id}
              className={styles.row}
              style={{ paddingLeft: `${indentLevelOf(items, index) * 16 + 8}px` }}
            >
              {/*
               * 折叠箭头是**独立按钮** —— 它只切折叠，不该顺带滚动。
               * 没有子条目时渲染一个等宽的空占位，文字才与有箭头的那些左对齐。
               */}
              {collapsible ? (
                <IconButton
                  className={styles.arrow}
                  icon={
                    <AppIcon
                      name='triangle-down'
                      size={14}
                      className={cx(styles.arrowIcon, collapsed && styles.arrowIconCollapsed)}
                    />
                  }
                  label={item.text}
                  onClick={() => toggleCollapsed(item.id)}
                  size='mini'
                  data-testid={`notes-toc-arrow-${item.id}`}
                />
              ) : (
                <span className={styles.arrowPlaceholder} />
              )}

              <Button
                type='text'
                className={cx(styles.item, active && styles.itemActive)}
                // `data-active` 供测试断言 —— CSS Module 的类名会被哈希，
                // 断言类名不可靠。
                data-active={active ? 'true' : undefined}
                title={item.text}
                onClick={() => {
                  item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  // 标题闪一下 —— 让用户看见「滚到的是这一段」。
                  flashHeading(item.element);
                  onSelect?.(item.id);
                }}
                data-testid={`notes-toc-item-${item.id}`}
              >
                <span className={styles.itemText}>{item.text}</span>
              </Button>
            </div>
          );
        })}
      </nav>
    </div>
  );
};

export default NoteTocPanel;
