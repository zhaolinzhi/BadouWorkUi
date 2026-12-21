/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, Prec } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileViewerProps } from '../../../core/ports';
import { getCodeEditorBaseTheme, codeEditorFontTheme, codeEditorSurfaceTheme } from '../../../theme/codeEditorTheme';
import { getCodeEditorConfig } from '../../../theme/codeEditorConfig';
import { loadLanguageSupport, shouldDisableHighlighting } from '../../../theme/codeEditorLanguageLoader';
import styles from './CodeViewer.module.css';

// 流式判定空闲超时：超过此时长无外部增长则视为流结束
const STREAMING_IDLE_MS = 1200;

/**
 * 统一代码查看/编辑器（纯展示 + 受控编辑，不做任何 I/O）。
 *
 * 基于 CodeMirror 6：语法高亮、行号、折叠、搜索（Cmd/Ctrl+F）、自动换行。
 * 配色由 `colorScheme` prop 决定，不读宿主的 ThemeContext；配色 token 走
 * `--fw-*` 变量，宿主覆盖 token 即可换肤。
 */
export const CodeViewer: React.FC<FileViewerProps> = ({
  content,
  onChange,
  language,
  fileName,
  readOnly = false,
  metadata,
  colorScheme = 'light',
}) => {
  const targetLine = metadata?.targetLine;
  const targetColumn = metadata?.targetColumn;

  const [languageExt, setLanguageExt] = useState<Extension[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);

  // 依赖宿主对 onChange 后的 content 做 1:1 同步回显来区分用户编辑与外部流式写入
  const userEditRef = useRef(false);
  const prevLenRef = useRef(content.length);
  const viewRef = useRef<EditorView | null>(null);
  const revealedTargetRef = useRef<string | null>(null);
  const streamingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const disableHighlight = shouldDisableHighlighting(content.length);

  // 语言切换时动态加载语法（大文件跳过）
  useEffect(() => {
    let cancelled = false;
    if (disableHighlight) {
      setLanguageExt([]);
      return;
    }
    void loadLanguageSupport(language, fileName).then((support) => {
      if (!cancelled) setLanguageExt(support ? [support] : []);
    });
    return () => {
      cancelled = true;
    };
  }, [language, fileName, disableHighlight]);

  // 文件切换时重置流式追踪基线，避免复用实例时携带上一个文件的长度造成误判
  useEffect(() => {
    prevLenRef.current = content.length;
    userEditRef.current = false;
    setIsStreaming(false);
    revealedTargetRef.current = null;
    // content 刻意不在依赖里：只在文件身份变化时重置基线
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, fileName]);

  useEffect(() => {
    if (!targetLine || targetLine < 1) return;
    const view = viewRef.current;
    if (!view) return;

    if (targetLine > view.state.doc.lines) return;

    const targetKey = `${fileName ?? ''}:${targetLine}:${targetColumn ?? ''}`;
    if (revealedTargetRef.current === targetKey) return;
    revealedTargetRef.current = targetKey;

    const line = view.state.doc.line(targetLine);
    const columnOffset =
      targetColumn == null || targetColumn < 1 ? 0 : Math.min(targetColumn - 1, Math.max(0, line.length));
    const position = line.from + columnOffset;
    view.dispatch({
      selection: { anchor: position },
      effects: EditorView.scrollIntoView(position, { y: 'center' }),
    });
  }, [fileName, targetColumn, targetLine, content.length]);

  // 区分外部流式增长 vs 用户编辑：外部增长时显示角标并自动滚到底
  useEffect(() => {
    const grew = content.length > prevLenRef.current;
    prevLenRef.current = content.length;
    if (userEditRef.current) {
      userEditRef.current = false;
      return;
    }
    if (!grew) return;

    setIsStreaming(true);
    if (streamingTimerRef.current) clearTimeout(streamingTimerRef.current);
    streamingTimerRef.current = setTimeout(() => setIsStreaming(false), STREAMING_IDLE_MS);

    const view = viewRef.current;
    if (view && !view.hasFocus) {
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.length) });
    }
  }, [content]);

  useEffect(
    () => () => {
      if (streamingTimerRef.current) clearTimeout(streamingTimerRef.current);
    },
    []
  );

  const handleChange = useCallback(
    (val: string) => {
      userEditRef.current = true;
      onChange?.(val);
    },
    [onChange]
  );

  const basicSetupConfig = useMemo(
    () => ({
      lineNumbers: true,
      highlightActiveLineGutter: true,
      highlightActiveLine: true,
      foldGutter: !disableHighlight,
      searchKeymap: false, // 由下方 extensions 显式提供
    }),
    [disableHighlight]
  );

  const extensions = useMemo<Extension[]>(() => {
    // 换行/tab 宽度/字体均来自统一配置层
    const cfg = getCodeEditorConfig();
    return [
      ...(cfg.wrap ? [EditorView.lineWrapping] : []),
      EditorState.tabSize.of(cfg.tabSize),
      codeEditorFontTheme(),
      // Prec.highest 让 token 配色压过 CodeMirror 内建 light/dark 主题的背景色
      // （后者由 `theme` prop 注册）。
      Prec.highest(codeEditorSurfaceTheme()),
      highlightSelectionMatches(),
      keymap.of(searchKeymap),
      ...languageExt,
    ];
  }, [languageExt]);

  const editorStyle = useMemo(() => ({ height: '100%', textAlign: 'left' as const }), []);

  return (
    // `data-streaming` 把「正在被外部流式写入」暴露给宿主：角标文案由宿主自己渲染
    // （包内 viewer 不出文案）。
    <div className={styles.root} data-streaming={isStreaming ? 'true' : undefined}>
      <CodeMirror
        value={content}
        height='100%'
        theme={getCodeEditorBaseTheme(colorScheme === 'dark' ? 'dark' : 'light')}
        extensions={extensions}
        onChange={handleChange}
        onCreateEditor={(view: EditorView, _state: EditorState) => {
          viewRef.current = view;
        }}
        readOnly={readOnly}
        basicSetup={basicSetupConfig}
        style={editorStyle}
      />
    </div>
  );
};
