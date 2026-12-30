/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 「AI 帮写」消息流里的一条消息。
 *
 * 渲染结构与主应用会话消息流、问知识库共用共享层：
 *
 * - 正文 → `AiMessageText`（用户消息走纯文本气泡，助手消息走 Markdown）；
 * - 思考过程 → `AiThinkingBlock`（折叠面板 + 计时）；
 * - 结果操作 → `AiMessageText` 的 `footer` 插槽（复制 / 重新生成 / 替换选中 / 插入下方）。
 *
 * 打字机用共享层的 `useTypewriter` —— 与问知识库同一份实现。
 */

import { AiMessageText, AppIcon, IconButton, cx, useThinkingPanel, useTypewriter } from '@aionui/ui';
import { Button, Spin, Tooltip } from '@arco-design/web-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  collapseSelectionWhitespace,
  isSelectionSnapshotAlive,
  type NotesAiTurnSelection,
} from '../../hooks/notesAiSelection';
import type { NotesAiListMessage } from './notesAiMessages';
import styles from './AiWriteTurn.module.css';

export type AiWriteTurnProps = {
  /** 适配后的会话消息。 */
  message: NotesAiListMessage;
  /** 复制正文。 */
  onCopy: (text: string) => void;
  /** 重新生成这一轮。 */
  onRegenerate: () => void;
  /** 用正文替换选中的内容。 */
  onReplace: (selection: NotesAiTurnSelection, text: string) => void;
  /** 把正文插到选区下面。 */
  onInsertAfter: (selection: NotesAiTurnSelection | null, text: string) => void;
  /** 是否允许重新生成（只有最后一条 AI 回复可以）。 */
  canRegenerate: boolean;
};

/**
 * 量「折叠三行后放不放得下」。
 *
 * 引用块是不是该折叠，**按真实几何判断**，不靠字符数猜 ——
 * 拉丁文 60 字只占一两行，中文 60 字却能塞满三行，按字符数判会一边多出无意义的
 * 「展开」，一边该藏的没藏。
 *
 * 量法分两步，两步各摆成一种**真实渲染形态**：
 *   1. 摆成**展开态**（普通块级），读 `scrollHeight` —— 内容本来有多高；
 *   2. 摆成**折叠态**（`-webkit-box` + 三行 clamp），读 `clientHeight`
 *      —— 三行有多高。
 *   前者比后者高，就是装不下。
 *
 * 两步量的是各自的真实形态：展开态是块级、折叠态是 `-webkit-box`，换行结果
 * 可能略有差别 —— 这正是「用户看到的那个高度」，拿来比才对。
 *
 * 临时形态走**行内 style 属性**（不是 class 也不是 `style.xxx` 赋值）：
 * - 不碰 class —— React 管着 className，量完还得跟它对齐，容易打架；
 * - 不用 `style.xxx` —— jsdom 的 CSS 解析器不认 `-webkit-box` 这类值，
 *   用 `setAttribute` 整段替换最稳，量完把原样属性写回去即可。
 */
const measureQuoteOverflow = (element: HTMLElement): boolean => {
  const previousStyle = element.getAttribute('style');
  // ① 自然高度（展开态）—— 跟「收起」后看到的排版一样。
  element.setAttribute('style', 'display:block;-webkit-line-clamp:none;overflow:visible;');
  const naturalHeight = element.scrollHeight;
  // ② 折叠三行后的高度。
  element.setAttribute(
    'style',
    'display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;'
  );
  const clampedHeight = element.clientHeight;
  if (previousStyle === null) element.removeAttribute('style');
  else element.setAttribute('style', previousStyle);
  return naturalHeight > clampedHeight + 1;
};

const AiWriteTurn: React.FC<AiWriteTurnProps> = ({
  message,
  onCopy,
  onRegenerate,
  onReplace,
  onInsertAfter,
  canRegenerate,
}) => {
  const { t } = useTranslation();
  const isUser = message.role === 'user';
  /** 引用块是否展开 —— 装不下三行时默认折叠。 */
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  /** 引用原文是不是真的装不下三行 —— 量出来的，不是按字数猜的。 */
  const [quoteOverflows, setQuoteOverflows] = useState(false);
  /** 引用原文的 DOM —— 量溢出、盯宽度变化都要用。 */
  const quoteRef = useRef<HTMLParagraphElement>(null);

  /*
   * 思考折叠面板 —— 用共享层的 `useThinkingPanel`（展开/折叠 + 计时的行为
   * 只有这一份），自己渲染是为了加折叠箭头。
   */
  const {
    expanded: thinkingExpanded,
    toggle: toggleThinking,
    elapsedSeconds: thinkingElapsedSeconds,
    bodyRef: thinkingBodyRef,
  } = useThinkingPanel({
    active: Boolean(message.thinkingActive),
    content: message.thinking,
  });

  /* 打字机只在助手正文上工作 —— 用户消息是一次性出现的。 */
  const visible = useTypewriter(message.rawContent, !isUser && message.streaming);

  const textMessage = {
    id: message.id,
    position: message.position,
    content: { content: visible },
  };

  const selection = message.selection;
  /*
   * 这一轮能不能「替换选中内容」—— 除了要有 Range，还要 Range **仍然指向
   * 当初引用的那段内容**。
   *
   * 用户把选中的文字删掉之后，这个快照的 Range 仍然连着文档（Vditor 只改
   * 节点的 data、不换节点），编辑器那层「Range 属于本编辑器」的校验拦不住它 ——
   * 真去替换就会替换掉**残留的别的文字**，插入位置也不对。
   * 判据见 isSelectionSnapshotAlive。
   */
  const replaceable = Boolean(selection?.range) && isSelectionSnapshotAlive(selection);
  /*
   * 引用原文（显示用）—— 压掉冗余空白：选区横跨表格或大段空行时，原始文本
   * 里一堆换行会把正文顶出可视区，引用块看着像个空框。压完还为空 →
   * 没有可见内容 → 不渲染引用块。
   */
  const quoteText = collapseSelectionWhitespace(selection?.text ?? '');

  /*
   * 换了一条消息 / 引用文本变了就收起 —— 列表的 React key 是下标
   * （`notes-ai-${index}`），下标复用时组件实例会被换一条消息复用，
   * 展开态会残留在别的引用上。
   *
   * 放在 layout effect 里：复位与绘制之间不留一帧，用户看不到「新消息带着旧展开态」。
   */
  useLayoutEffect(() => {
    // 只有用户这一轮有展开态 —— AI 轮不碰（它的 rawContent 每帧都在变）。
    if (isUser) setQuoteExpanded(false);
  }, [isUser, message.rawContent, quoteText]);

  /*
   * 量引用是不是真的溢出三行。
   *
   * - `useLayoutEffect` 在绘制前跑 —— 首帧按「未折叠」渲染，量完再决定要不要
   *   clamp，用户看不到那一下抖动；
   * - `ResizeObserver` 盯宽度 —— 面板宽度变了要重量，否则宽了就该收起窄了就该展开。
   */
  useLayoutEffect(() => {
    const element = quoteRef.current;
    if (!element) return;
    const measure = (): void => {
      const overflows = measureQuoteOverflow(element);
      setQuoteOverflows((prev) => (prev === overflows ? prev : overflows));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [isUser, quoteText]);

  if (isUser) {
    /*
     * 用户这一轮引用了哪段文字 —— 显示在气泡下方。
     *
     * 会话内来自内存里的选区快照；刷新恢复的历史来自后端存的原文里剥出来的
     * 引用段（见 `notesAiSelection.ts`）。两边的显示形态一致。
     *
     * 只有用户这一轮显示引用块 —— AI 回复轮次不带引用块（它引用的是同一轮
     * 选区，显示两遍会让人以为答的是另一段）。
     */
    return (
      <article className={styles.turn} data-testid={`notes-ai-turn-${message.index}`}>
        <div className={styles.userBubble} data-testid='notes-ai-user'>
          <AiMessageText message={textMessage} />
        </div>
        {quoteText ? (
          <div className={styles.quote} data-testid='notes-ai-quote'>
            <span className={styles.quoteLabel}>
              {t('settings.notesAiWriteQuotedLabel', { defaultValue: '已引用所选文字' })}
            </span>
            {/*
             * 折叠态是**叠加**在基础排版上的，不是替换 —— `.quoteTextClamped`
             * 只管 line-clamp，字体/行高/颜色/换行都还在 `.quoteText` 里。
             */}
            <p
              ref={quoteRef}
              className={cx(styles.quoteText, quoteOverflows && !quoteExpanded && styles.quoteTextClamped)}
              data-testid='notes-ai-quote-text'
            >
              {quoteText}
            </p>
            {quoteOverflows ? (
              <Button
                type='text'
                className={styles.quoteToggle}
                onClick={() => setQuoteExpanded((prev) => !prev)}
                data-testid='notes-ai-quote-toggle'
              >
                {quoteExpanded
                  ? t('settings.notesAiWriteQuotedCollapse', { defaultValue: '收起' })
                  : t('settings.notesAiWriteQuotedExpand', { defaultValue: '展开' })}
              </Button>
            ) : null}
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <article className={styles.turn} data-testid={`notes-ai-turn-${message.index}`}>
      <div className={styles.identity}>
        <AppIcon name='assistant-brand' size={20} className={styles.identityBrand} />
        <span>{t('settings.notesAiWriteAgent', { defaultValue: 'BadouWork 管家' })}</span>
      </div>

      {message.loading ? (
        <div className={styles.thinking} data-testid='notes-ai-thinking'>
          <Spin size={12} />
          {t('settings.notesAiWriteThinking', { defaultValue: '正在生成回答…' })}
        </div>
      ) : null}

      {/*
       * 工具执行中 —— 模型说「我去查一下」之后会去调工具，这段时间既没有正文
       * 也没有思考。没有这条提示，界面上只剩一个走秒的计时器，看起来就是卡死了
       * （与问知识库页同一套提示）。
       */}
      {message.toolActive ? (
        <div className={styles.thinking} data-testid='notes-ai-tool-active'>
          <Spin size={12} />
          {/*
           * 工具名来自后端 `tool_call` 帧 —— 有名字就说清楚是哪个工具，
           * 没有就回退到通用文案。
           */}
          {message.toolName
            ? t('settings.notesAiWriteToolRunningNamed', {
                name: message.toolName,
                defaultValue: '正在调用工具 {{name}}…',
              })
            : t('settings.notesAiWriteToolRunning', { defaultValue: '正在调用工具…' })}
        </div>
      ) : null}

      {/* 工具以 error / canceled 告终 —— 明确告诉用户「没成功」，而不是干等。 */}
      {message.toolFailed ? (
        <div className={styles.thinking} data-testid='notes-ai-tool-failed'>
          {t('settings.notesAiWriteToolFailed', { defaultValue: '工具执行失败，请稍后重试' })}
        </div>
      ) : null}

      <div className={styles.bubble} data-testid='notes-ai-reply'>
        {message.thinking ? (
          /*
           * 思考折叠面板 —— 自己渲染，而不是直接用共享层的 `AiThinkingBlock`。
           *
           * 为什么不用共享组件：它只给「思考完成 · Ns」一段文字和一个可点的标题，
           * **没有展开/收起的视觉标识** —— 用户看不出那行字能点。共享层导出了
           * `useThinkingPanel`（展开/折叠 + 计时的行为一份），这里用同一份 hook
           * 自己渲染，好加折叠箭头。
           *
           * 箭头：折叠 ▸ / 展开 ▾ —— 状态直接来自 hook 的 `expanded`。
           */
          <div className={styles.thinkingBlock}>
            <button
              type='button'
              className={styles.thinkingHeader}
              onClick={toggleThinking}
              aria-expanded={thinkingExpanded}
              data-testid='notes-ai-thinking-toggle'
            >
              <AppIcon
                name='right'
                size={12}
                className={cx(styles.thinkingCaret, thinkingExpanded && styles.thinkingCaretExpanded)}
              />
              <span className={styles.thinkingSummary}>
                {thinkingExpanded
                  ? t('settings.notesAiWriteThinking', { defaultValue: '正在生成回答…' })
                  : t('settings.notesAiWriteThinkingDone', { defaultValue: '思考完成' })}
                {` · ${thinkingElapsedSeconds}s`}
              </span>
            </button>
            <div
              ref={thinkingBodyRef}
              className={styles.thinkingBody}
              data-expanded={thinkingExpanded ? 'true' : 'false'}
              data-testid='notes-ai-thinking-body'
            >
              {message.thinking}
            </div>
          </div>
        ) : null}

        {/*
         * 本轮结束了，但一个字都没生成（模型只思考、或者直接空转）。
         *
         * 不说一声的话，界面上只剩一个「思考完成」—— 用户分不清是还在想还是
         * 没戏了，只能把同样的问题再发一遍，于是列表里出现两条一样的问句。
         * 这里给个明确说法 + 一个重试入口。
         */}
        {message.empty ? (
          <div className={styles.emptyAnswer} data-testid='notes-ai-empty-answer'>
            <span>{t('settings.notesAiWriteEmptyAnswer', { defaultValue: '本轮没有生成内容' })}</span>
            {canRegenerate ? (
              <Button type='text' size='small' onClick={onRegenerate} data-testid='notes-ai-empty-retry'>
                {t('common.retry', { defaultValue: 'Retry' })}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/*
         * 正文 + 结果操作 —— 操作走 `AiMessageText` 的 footer 插槽，
         * 共享层不认这些语义，由这里渲染。
         */}
        <AiMessageText
          message={textMessage}
          contentClassName={styles.bubbleContent}
          footer={
            /*
             * 结果操作 —— 只在正文出来、且这一轮已经生成完之后出现
             * （生成中按「重新生成」没有意义）。
             * 「替换选中内容」在没有引用选区时不可用 —— 无从替换。
             */
            !message.streaming && visible ? (
              <div
                className={styles.actions}
                role='group'
                aria-label={t('settings.notesAiWriteResultActions', { defaultValue: 'Result actions' })}
                data-testid='notes-ai-actions'
              >
                {/*
                 * 悬浮提示一律走 Arco Tooltip —— 它渲染在 portal 里，面板的滚动区
                 * 裁不掉；设计稿那个自定义浮层就是为了绕开裁剪，用 Arco 更省事。
                 * 所以这些按钮**不带原生 title**（两套提示会重复），提示文案与
                 * 无障碍名称一致。
                 */}
                <Tooltip content={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}>
                  <IconButton
                    icon={<AppIcon name='copy' size={16} />}
                    label={t('settings.notesAiWriteCopy', { defaultValue: 'Copy' })}
                    onClick={() => onCopy(visible)}
                    data-testid='notes-ai-action-copy'
                  />
                </Tooltip>

                {canRegenerate ? (
                  <Tooltip content={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}>
                    <IconButton
                      icon={<AppIcon name='refresh' size={16} />}
                      label={t('settings.notesAiWriteRegenerate', { defaultValue: 'Regenerate' })}
                      onClick={onRegenerate}
                      data-testid='notes-ai-action-regenerate'
                    />
                  </Tooltip>
                ) : null}

                {/*
                 * 「替换选中内容」没有引用选区时禁用 —— 禁用按钮也要能出提示：
                 * 共享层 IconButton 打了 Arco 内部约定的 __BYTE_BUTTON 标记，
                 * Arco 会给禁用态套一层 span，浮层照样弹得出来。文案换成
                 * 「没有可替换的选区」解释为什么不能替换。
                 */}
                <Tooltip
                  content={
                    replaceable
                      ? t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })
                      : t('settings.notesAiWriteReplaceUnavailable', { defaultValue: 'No selection to replace' })
                  }
                >
                  <IconButton
                    icon={<AppIcon name='text-replace' size={16} />}
                    label={t('settings.notesAiWriteReplace', { defaultValue: 'Replace selection' })}
                    disabled={!replaceable}
                    onClick={() => selection && onReplace(selection, visible)}
                    data-testid='notes-ai-action-replace'
                  />
                </Tooltip>

                {/*
                 * 「插入下方」永远可用 —— 首选引用选区下面，没有就插在当前光标处。
                 *
                 * 恢复的历史轮次拿不回 Range（后端不存），但这不是「没有可插入的位置」
                 * —— 光标处就是位置。hook 的 `insertAfterRange(null, html)` 会先 focus
                 * 编辑器、再在光标处插入。
                 */}
                <Tooltip content={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}>
                  <IconButton
                    icon={<AppIcon name='insert-below' size={16} />}
                    label={t('settings.notesAiWriteInsert', { defaultValue: 'Insert below' })}
                    onClick={() => onInsertAfter(selection, visible)}
                    data-testid='notes-ai-action-insert'
                  />
                </Tooltip>
              </div>
            ) : null
          }
        />

        {message.interrupted ? (
          <div className={styles.interrupted} data-testid='notes-ai-interrupted'>
            {t('settings.notesAiWriteInterrupted', { defaultValue: '连接中断' })}
          </div>
        ) : null}
      </div>
    </article>
  );
};

/*
 * memo —— 依赖「消息对象身份稳定」：适配层（notesAiMessages）对历史消息做
 * WeakMap 缓存，未变的消息每次拿到同一份适配 props；流式帧只有最后一条换新
 * 对象。于是历史 turn 的 props 浅比较不变 → 跳过重渲染，打字机逐字刷新不会
 * 拖着整条消息流一起跑。
 */
export default React.memo(AiWriteTurn);
