/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { useTypingAnimation } from '@/renderer/hooks/chat/useTypingAnimation';
// 走深路径导入 Arco：部分既有测试对 '@arco-design/web-react' 做了只含 Message 的局部
// vi.mock，从根路径导入会让 Radio / Button 变成 undefined 并炸掉渲染。深路径是另一个
// 模块标识，不受那些局部 mock 影响。/
// Import Arco via deep paths: several existing tests partially `vi.mock` the root
// '@arco-design/web-react' with only `Message`, which would leave Radio / Button
// undefined and break rendering. A deep path is a distinct module id and is unaffected.
import Button from '@arco-design/web-react/es/Button';
import Radio, { type RadioGroupProps } from '@arco-design/web-react/es/Radio';
import { FullScreen, OffScreen } from '@icon-park/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useScrollSyncTarget } from '../../hooks/useScrollSyncHelpers';
import {
  generatePickerScript,
  INSPECT_ELEMENT_PREFIX,
  PICK_ELEMENT_MESSAGE,
  type PickedElement,
} from './htmlPickerScript';

/**
 * 选中元素的数据结构 / Selected element data structure
 *
 * 点选脚本回传 `PickedElement` 全量字段，但为了兼容历史通道里的残缺
 * payload（旧版本脚本只带 html/tag），除 html/tag 外全部可选。
 * The picker script sends the full `PickedElement`, but every field except
 * `html`/`tag` stays optional for backward compatibility with older payloads.
 */
export type InspectedElement = Partial<Omit<PickedElement, 'html' | 'tag'>> & {
  /** 完整 HTML / Full HTML */
  html: string;
  /** 简化标签名 / Simplified tag name */
  tag: string;
};

interface HTMLRendererProps {
  content: string;
  file_path?: string;
  workspace?: string;
  isDirty?: boolean;
  containerRef?: React.RefObject<HTMLDivElement>;
  onScroll?: (scrollTop: number, scrollHeight: number, clientHeight: number) => void;
  inspectMode?: boolean; // 是否开启检查模式 / Whether inspect mode is enabled
  copySuccessMessage?: string;
  /** 元素选中回调 / Element selected callback */
  onElementSelected?: (element: InspectedElement) => void;
}

// Electron webview 元素的类型定义 / Type definition for Electron webview element
interface ElectronWebView extends HTMLElement {
  src: string;
  executeJavaScript: (code: string) => Promise<void>;
}

type HtmlPreviewSourceKind = 'file' | 'data';
type HtmlPreviewLogLevel = 'info' | 'warn' | 'error';

/**
 * 预览视口宽度档位 / Preview viewport width presets
 *
 * `auto` 表示自适应（宽度 100%，随面板变化）；其余是固定像素宽，用来模拟
 * 手机 / 平板 / 桌面视口。`'1440'` 在窄面板下由 `maxWidth: 100%` 兜住，不会溢出。/
 * `auto` follows the panel width; the numeric presets emulate phone / tablet /
 * desktop viewports, and are clamped by `max-width: 100%` on narrow panels.
 */
export type PreviewDevice = 'auto' | '375' | '768' | '1440';

/**
 * 工具栏里的设备档位 / Device presets shown in the toolbar
 *
 * `labelKey` 指向设备名文案，按钮上再补一个像素宽度数字，让用户知道
 * 模拟的视口有多宽。/
 * `labelKey` points at the device name; the button also shows the pixel width so
 * the emulated viewport size is obvious.
 */
const DEVICE_OPTIONS: { value: PreviewDevice; labelKey: string; width?: number }[] = [
  { value: 'auto', labelKey: 'preview.html.deviceAuto' },
  { value: '375', labelKey: 'preview.html.deviceMobile', width: 375 },
  { value: '768', labelKey: 'preview.html.deviceTablet', width: 768 },
  { value: '1440', labelKey: 'preview.html.deviceDesktop', width: 1440 },
];

function logHtmlPreview(level: HtmlPreviewLogLevel, message: string, data?: unknown): void {
  const rendererLogger = ipcBridge.application?.writeRendererLog;
  if (!rendererLogger) return;

  void rendererLogger
    .invoke({
      level,
      tag: 'HTMLRenderer',
      message,
      data,
    })
    .catch((error: unknown) => {
      console.warn('[HTMLRenderer] Failed to write renderer log:', error);
    });
}

function getFileNameFromPath(filePath?: string): string | undefined {
  return filePath?.split(/[\\/]/).pop() || undefined;
}

function summarizePreviewUrl(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('data:')) {
    return `data:text/html (${url.length} chars)`;
  }
  if (url.startsWith('file://')) {
    return `file://${getFileNameFromPath(url) ?? ''}`;
  }
  return url;
}

/**
 * 兜底归一化点选 payload / Normalize a picked element payload with fallbacks
 *
 * webview console 与 iframe postMessage 两条通道共用。payload 不是对象时返回 null；
 * html/tag 缺失或非字符串时补空串，避免下游 `addDomSnippet` 拿到 undefined，
 * 其余字段原样透传。/ Shared by both the webview console channel and the iframe
 * postMessage channel. Returns null for non-object payloads; missing or
 * non-string html/tag fall back to '' so downstream `addDomSnippet` never sees
 * undefined, while all other fields pass through untouched.
 */
function normalizePickedPayload(data: unknown): InspectedElement | null {
  if (typeof data !== 'object' || data === null) return null;
  const raw = data as Record<string, unknown>;
  return {
    ...raw,
    html: typeof raw.html === 'string' ? raw.html : '',
    tag: typeof raw.tag === 'string' ? raw.tag : '',
  };
}

/**
 * 点选高亮框的状态 / State behind the picked-element highlight box
 *
 * 父层（frame 外层容器）上的高亮框，按回传视口尺寸换算后定位。
 * Highlight box drawn on the parent layer (outside the frame), positioned with
 * the rescaled rect.
 */
type PickedHighlight = {
  /** 元素在预览视口内的矩形 / Element rect inside the preview viewport */
  rect: { x: number; y: number; w: number; h: number };
  /** 标签上展示的选择器 / Selector shown on the label */
  selector: string;
  /** 回传时的预览视口尺寸 / Preview viewport size reported by the picker */
  innerWidth: number;
  innerHeight: number;
};

/**
 * rect 字段守卫：历史通道的 payload 可能没有 rect / Guard for the rect field:
 * legacy payloads may not carry one
 */
function isNumericRect(rect: unknown): rect is { x: number; y: number; w: number; h: number } {
  if (typeof rect !== 'object' || rect === null) return false;
  const candidate = rect as Record<string, unknown>;
  return [candidate.x, candidate.y, candidate.w, candidate.h].every((value) => typeof value === 'number');
}

/**
 * 解析 webview console-message 里的点选消息 / Parse an inspect element console message
 *
 * 消息必须以 `INSPECT_ELEMENT_PREFIX` 开头，其后是 JSON；前缀不符、JSON 损坏
 * 或 payload 不是对象时返回 null。/ The message must start with
 * `INSPECT_ELEMENT_PREFIX` followed by JSON. Returns null when the prefix
 * mismatches, the JSON is malformed, or the payload is not an object.
 */
export function parseInspectMessage(message: string): InspectedElement | null {
  if (!message.startsWith(INSPECT_ELEMENT_PREFIX)) return null;
  try {
    const jsonStr = message.slice(INSPECT_ELEMENT_PREFIX.length);
    return normalizePickedPayload(JSON.parse(jsonStr) as unknown);
  } catch {
    return null;
  }
}

/**
 * 解析相对路径为绝对路径 / Resolve relative path to absolute path
 * @param basePath 基础文件路径 / Base file path
 * @param relativePath 相对路径 / Relative path
 * @returns 绝对路径 / Absolute path
 */
function resolveRelativePath(basePath: string, relativePath: string): string {
  // 去除协议前缀 / Remove protocol prefix
  const cleanBasePath = basePath.replace(/^file:\/\//, '');
  const baseDir =
    cleanBasePath.substring(0, cleanBasePath.lastIndexOf('/') + 1) ||
    cleanBasePath.substring(0, cleanBasePath.lastIndexOf('\\') + 1);

  // 如果相对路径已经是绝对路径，直接返回 / If relative path is already absolute, return directly
  if (relativePath.startsWith('/') || /^[a-zA-Z]:/.test(relativePath)) {
    return relativePath;
  }

  // 处理 ./ 和 ../ / Handle ./ and ../
  const parts = baseDir.replace(/\\/g, '/').split('/').filter(Boolean);
  const relParts = relativePath.replace(/\\/g, '/').split('/');

  for (const part of relParts) {
    if (part === '..') {
      parts.pop();
    } else if (part !== '.') {
      parts.push(part);
    }
  }

  // 保留 Windows 盘符格式 / Preserve Windows drive letter format
  if (/^[a-zA-Z]:/.test(baseDir)) {
    return parts.join('/');
  }
  return '/' + parts.join('/');
}

/**
 * 内联化 HTML 中的相对资源（用于 browser iframe）
 * Inline relative resources in HTML (for browser iframe)
 *
 * - img src -> base64 data URL
 * - link href (CSS) -> inline <style> tag
 * - script src -> inline <script> tag
 *
 * @param html HTML 内容 / HTML content
 * @param basePath 基础文件路径 / Base file path
 * @returns 处理后的 HTML / Processed HTML
 */
async function inlineRelativeResources(html: string, basePath: string, workspace?: string): Promise<string> {
  let result = html;

  // 1. 处理 <img src="relative"> -> base64 / Handle <img src="relative"> -> base64
  const imgRegex = /<img([^>]*)\ssrc=["'](?!https?:\/\/|data:|\/\/)([^"']+)["']([^>]*)>/gi;
  const imgMatches = [...result.matchAll(imgRegex)];

  for (const match of imgMatches) {
    const [fullMatch, before, src, after] = match;
    try {
      const absolutePath = resolveRelativePath(basePath, src);
      const dataUrl = await ipcBridge.fs.getImageBase64.invoke({ path: absolutePath, workspace });
      if (dataUrl) {
        // getImageBase64 已经返回完整的 data URL / getImageBase64 already returns complete data URL
        const newTag = `<img${before} src="${dataUrl}"${after}>`;
        result = result.replace(fullMatch, newTag);
      }
    } catch (e) {
      console.warn('[HTMLRenderer] Failed to inline image:', src, e);
    }
  }

  // 2. 处理 <link href="relative" rel="stylesheet"> -> <style> / Handle CSS links -> inline <style>
  const linkRegex = /<link([^>]*)\shref=["'](?!https?:\/\/|data:|\/\/)([^"']+)["']([^>]*)>/gi;
  const linkMatches = [...result.matchAll(linkRegex)];

  for (const match of linkMatches) {
    const [fullMatch, _before, href, _after] = match;
    // 检查是否为 stylesheet / Check if it's a stylesheet
    const isStylesheet = /rel=["']stylesheet["']/i.test(fullMatch) || href.endsWith('.css');
    if (isStylesheet) {
      try {
        const absolutePath = resolveRelativePath(basePath, href);
        const cssContent = await ipcBridge.fs.readFile.invoke({ path: absolutePath, workspace });
        if (cssContent) {
          // 替换 CSS 中的相对 url() 引用为 base64 / Replace relative url() references in CSS with base64
          let processedCss = cssContent;
          const cssUrlRegex = /url\(["']?(?!https?:\/\/|data:|\/\/)([^"')]+)["']?\)/gi;
          const cssUrlMatches = [...processedCss.matchAll(cssUrlRegex)];

          for (const urlMatch of cssUrlMatches) {
            const [urlFullMatch, urlPath] = urlMatch;
            try {
              // CSS 文件的基础路径 / Base path for CSS file
              const cssBasePath = absolutePath;
              const resourcePath = resolveRelativePath(cssBasePath, urlPath);
              const dataUrl = await ipcBridge.fs.getImageBase64.invoke({ path: resourcePath, workspace });
              if (dataUrl) {
                // getImageBase64 已经返回完整的 data URL / getImageBase64 already returns complete data URL
                processedCss = processedCss.replace(urlFullMatch, `url("${dataUrl}")`);
              }
            } catch (e) {
              console.warn('[HTMLRenderer] Failed to inline CSS resource:', urlPath, e);
            }
          }

          const styleTag = `<style>${processedCss}</style>`;
          result = result.replace(fullMatch, styleTag);
        }
      } catch (e) {
        console.warn('[HTMLRenderer] Failed to inline CSS:', href, e);
      }
    }
  }

  // 3. 处理 <script src="relative"> -> inline <script> / Handle script tags -> inline
  const scriptRegex = /<script([^>]*)\ssrc=["'](?!https?:\/\/|data:|\/\/)([^"']+)["']([^>]*)><\/script>/gi;
  const scriptMatches = [...result.matchAll(scriptRegex)];

  for (const match of scriptMatches) {
    const [fullMatch, before, src, after] = match;
    try {
      const absolutePath = resolveRelativePath(basePath, src);
      const scriptContent = await ipcBridge.fs.readFile.invoke({ path: absolutePath, workspace });
      if (scriptContent) {
        // 保留其他属性（如 type, defer, async 等，但 async/defer 对 inline 无效）
        // Keep other attributes (like type, but defer/async don't work for inline)
        const attrsToKeep = (before + after).replace(/\s*(defer|async)\s*/gi, '');
        const scriptTag = `<script${attrsToKeep}>${scriptContent}</script>`;
        result = result.replace(fullMatch, scriptTag);
      }
    } catch (e) {
      console.warn('[HTMLRenderer] Failed to inline script:', src, e);
    }
  }

  return result;
}

/**
 * HTML 渲染器组件
 * HTML renderer component
 *
 * 在 iframe/webview 中渲染 HTML 内容（自动检测环境）
 * Renders HTML content in iframe/webview (auto-detect environment)
 */
const HTMLRenderer: React.FC<HTMLRendererProps> = ({
  content,
  file_path,
  workspace,
  isDirty = false,
  containerRef,
  onScroll,
  inspectMode = false,
  copySuccessMessage,
  onElementSelected,
}) => {
  const { t } = useTranslation();
  const divRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null); // 全屏目标（含工具栏）/ Fullscreen target (toolbar included)
  const webviewRef = useRef<ElectronWebView | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const webviewLoadedRef = useRef(false); // 跟踪 webview 是否已加载 / Track if webview is loaded
  const lastLoggedSourceRef = useRef<string | null>(null);
  const isSyncingScrollRef = useRef(false); // 防止滚动同步循环 / Prevent scroll sync loops
  const [webviewContentHeight, setWebviewContentHeight] = useState(0); // webview 内容高度 / webview content height
  const [inlinedHtmlContent, setInlinedHtmlContent] = useState<string>(''); // 内联化后的 HTML（用于 browser iframe）/ Inlined HTML (for browser iframe)
  const [device, setDevice] = useState<PreviewDevice>('auto'); // 预览视口宽度档位 / Preview viewport width preset
  const [pickedHighlight, setPickedHighlight] = useState<PickedHighlight | null>(null); // 点选高亮框 / Picked highlight box
  const [isFullscreen, setIsFullscreen] = useState(false); // 是否处于全屏 / Whether fullscreen is active
  const [currentTheme, setCurrentTheme] = useState<'light' | 'dark'>(() => {
    return (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
  });

  // 检测是否在 Electron 环境 / Detect if in Electron environment
  const isElectron = useMemo(() => typeof window !== 'undefined' && window.electronAPI !== undefined, []);

  // 监听主题变化 / Monitor theme changes
  useEffect(() => {
    const updateTheme = () => {
      const theme = (document.documentElement.getAttribute('data-theme') as 'light' | 'dark') || 'light';
      setCurrentTheme(theme);
    };

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => observer.disconnect();
  }, []);

  // 判断是否应该直接从文件加载（保留正常 file:// origin 和 Web Storage）- 仅 Electron 环境
  // Determine if should load directly from file (keeps normal file:// origin and Web Storage) - Electron only
  const shouldLoadFromFile = useMemo(() => {
    return isElectron && Boolean(file_path) && !isDirty;
  }, [file_path, isDirty, isElectron]);

  // 检查是否有相对资源（用于 browser inline 处理）
  // Check if has relative resources (for browser inline processing)
  const hasRelativeResources = useMemo(() => {
    return (
      /<link[^>]+href=["'](?!https?:\/\/|data:|\/\/)[^"']+["']/i.test(content) ||
      /<script[^>]+src=["'](?!https?:\/\/|data:|\/\/)[^"']+["']/i.test(content) ||
      /<img[^>]+src=["'](?!https?:\/\/|data:|\/\/)[^"']+["']/i.test(content)
    );
  }, [content]);

  // 流式打字动画：HTML 预览在使用 data URL 渲染时也能获得流式体验
  // Typing animation: provide streaming experience when rendering via data URL
  const { displayedContent } = useTypingAnimation({
    content,
    enabled: !shouldLoadFromFile && !hasRelativeResources,
    speed: 40,
  });

  const htmlContent = useMemo(
    () => (shouldLoadFromFile ? content : displayedContent),
    [shouldLoadFromFile, content, displayedContent]
  );

  // 在 browser 环境下，当有相对资源时进行内联化处理
  // In browser environment, inline relative resources when present
  useEffect(() => {
    if (isElectron) {
      // Electron 环境不需要内联化，使用 webview 加载
      // Electron environment doesn't need inlining, uses webview loading
      return;
    }

    if (!hasRelativeResources || !file_path) {
      // 没有相对资源或没有文件路径，使用原始内容
      // No relative resources or no file path, use original content
      setInlinedHtmlContent(content);
      return;
    }

    // Browser 环境且有相对资源，进行内联化处理
    // Browser environment with relative resources, perform inlining
    let cancelled = false;
    inlineRelativeResources(content, file_path, workspace)
      .then((inlined) => {
        if (!cancelled) {
          setInlinedHtmlContent(inlined);
        }
      })
      .catch((e) => {
        console.warn('[HTMLRenderer] Failed to inline resources:', e);
        if (!cancelled) {
          setInlinedHtmlContent(content); // 回退到原始内容 / Fallback to original content
        }
      });

    return () => {
      cancelled = true;
    };
  }, [content, file_path, isElectron, hasRelativeResources, workspace]);

  // 生成检查模式注入脚本 / Generate inspect mode injection script
  // 使用 useMemo 缓存，只在 inspectMode 改变时重新生成 / Use useMemo to cache, only regenerate when inspectMode changes
  // 声明在 browserHtmlContent 之前，iframe 分支的 srcdoc 注入要复用它
  // Declared before browserHtmlContent, which reuses it for the srcdoc injection
  const copySuccessText = useMemo(() => copySuccessMessage ?? '✓ Copied HTML snippet', [copySuccessMessage]);
  const inspectScript = useMemo(
    () => generatePickerScript({ enabled: inspectMode, copySuccess: copySuccessText }),
    [inspectMode, copySuccessText]
  );

  // 用于 browser iframe 的最终 HTML 内容
  // Final HTML content for browser iframe
  // 检查模式时把点选脚本包上 <script> 插到最后一个 </body> 之前（找不到就追加到末尾）。
  // 复用上面的 inspectScript：非检查模式时它虽会生成「恢复光标」脚本，但本分支
  // 只在 inspectMode 为真时注入，不会污染预览。
  // When inspect mode is on, wrap the picker script in <script> and inject it
  // before the last </body> (appended at the end when no </body> exists).
  // Reuses `inspectScript` above — only injected when inspect mode is on.
  const browserHtmlContent = useMemo(() => {
    const base = hasRelativeResources && file_path ? inlinedHtmlContent || content : displayedContent; // 在内联化完成前显示原始内容 / Show original content before inlining completes
    if (!inspectMode) return base;

    // 脚本产物不含 </script> 子串，可直接嵌入 <script> 标签
    // The script never contains a </script> substring, safe to embed
    const scriptTag = `<script>${inspectScript}</script>`;
    const bodyCloseIndex = base.toLowerCase().lastIndexOf('</body>');
    if (bodyCloseIndex === -1) return base + scriptTag;
    return base.slice(0, bodyCloseIndex) + scriptTag + base.slice(bodyCloseIndex);
  }, [hasRelativeResources, file_path, inlinedHtmlContent, content, displayedContent, inspectMode, inspectScript]);

  // 计算 webview 的 src
  // Calculate webview src
  const webviewSrc = useMemo(() => {
    // 如果有文件路径且内容未被编辑，直接用 file:// URL 加载，避免 data: URL 的 opaque origin 限制
    // If file path exists and content is clean, load via file:// to avoid data: URL opaque origin limits
    if (shouldLoadFromFile && file_path) {
      return `file://${file_path}`;
    }

    // 否则使用 data URL（适用于动态生成的 HTML 或没有外部资源的情况）
    // Otherwise use data URL (for dynamically generated HTML or no external resources)
    let html = htmlContent;

    // 注入 base 标签支持相对路径 / Inject base tag for relative paths
    if (file_path) {
      const fileDir = file_path.substring(0, file_path.lastIndexOf('/') + 1);
      const base_url = `file://${fileDir}`;

      // 检查是否已有 base 标签 / Check if base tag exists
      if (!html.match(/<base\s+href=/i)) {
        if (html.match(/<head>/i)) {
          html = html.replace(/<head>/i, `<head><base href="${base_url}">`);
        } else if (html.match(/<html>/i)) {
          html = html.replace(/<html>/i, `<html><head><base href="${base_url}"></head>`);
        } else {
          html = `<head><base href="${base_url}"></head>${html}`;
        }
      }
    }

    const encoded = encodeURIComponent(html);
    return `data:text/html;charset=utf-8,${encoded}`;
  }, [htmlContent, file_path, shouldLoadFromFile]);

  const webviewSourceKind: HtmlPreviewSourceKind = shouldLoadFromFile ? 'file' : 'data';
  const webviewSourceReason = useMemo(() => {
    if (shouldLoadFromFile) {
      return 'clean-local-file';
    }
    if (!file_path) return 'inline-content';
    if (isDirty) return 'dirty-content';
    return 'memory-preview';
  }, [file_path, isDirty, shouldLoadFromFile]);

  useEffect(() => {
    if (!isElectron) return;

    const sourceLogKey = `${webviewSourceKind}:${webviewSourceReason}:${file_path ?? ''}:${String(isDirty)}`;
    if (lastLoggedSourceRef.current === sourceLogKey) return;
    lastLoggedSourceRef.current = sourceLogKey;

    logHtmlPreview('info', 'html_preview_source_selected', {
      source: webviewSourceKind,
      reason: webviewSourceReason,
      fileName: getFileNameFromPath(file_path),
      hasFilePath: Boolean(file_path),
      isDirty: Boolean(isDirty),
      contentLength: content.length,
      src: summarizePreviewUrl(webviewSrc),
    });
  }, [content.length, file_path, isDirty, isElectron, webviewSourceKind, webviewSourceReason, webviewSrc]);

  // 当 webviewSrc 改变时重置加载状态 / Reset loading state when webviewSrc changes
  useEffect(() => {
    webviewLoadedRef.current = false;
  }, [webviewSrc]);

  // 监听 webview 加载完成
  // 依赖 webviewSrc 确保 webview 重新挂载时重新添加监听器
  // Depend on webviewSrc to ensure listeners are re-added when webview remounts
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    const handleDidFinishLoad = () => {
      webviewLoadedRef.current = true; // 标记为已加载 / Mark as loaded
    };

    const handleDidFailLoad = (event: Event) => {
      const loadEvent = event as Event & {
        errorCode?: number;
        errorDescription?: string;
        validatedURL?: string;
        isMainFrame?: boolean;
      };

      logHtmlPreview('error', 'html_preview_webview_failed_load', {
        errorCode: loadEvent.errorCode,
        errorDescription: loadEvent.errorDescription,
        isMainFrame: loadEvent.isMainFrame,
        url: summarizePreviewUrl(loadEvent.validatedURL || webviewSrc),
      });
    };

    webview.addEventListener('did-finish-load', handleDidFinishLoad);
    webview.addEventListener('did-fail-load', handleDidFailLoad);

    return () => {
      webview.removeEventListener('did-finish-load', handleDidFinishLoad);
      webview.removeEventListener('did-fail-load', handleDidFailLoad);
    };
  }, [webviewSrc]);

  // 执行脚本注入的函数 / Function to execute script injection
  // 使用 useCallback 缓存，避免每次渲染都创建新函数 / Use useCallback to cache, avoid creating new function on each render
  const executeScript = useCallback(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    // executeJavaScript 返回 Promise，需要处理 / executeJavaScript returns Promise, need to handle it
    void webview
      .executeJavaScript(inspectScript)
      .then(() => {
        // Script injected successfully
      })
      .catch((_error) => {
        // Failed to inject inspect script
      });
  }, [inspectScript, inspectMode]);

  // 注入检查模式脚本 / Inject inspect mode script
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    // 如果 webview 已经加载完成，立即执行脚本 / If webview is already loaded, execute script immediately
    if (webviewLoadedRef.current) {
      executeScript();
    }

    // 同时监听未来的页面加载事件 / Also listen for future page loads
    const handleLoad = () => {
      executeScript();
    };

    webview.addEventListener('did-finish-load', handleLoad);

    return () => {
      webview.removeEventListener('did-finish-load', handleLoad);
    };
  }, [executeScript]);

  /**
   * 包一层外部回调：先记录点选结果（父层画高亮框），再透传给外部 onElementSelected。
   * 高亮只在检查模式开启时叠加显示；payload 处理与外部回调不受影响。
   * Wrap the external callback: record the pick for the parent-layer highlight
   * first, then forward to the external onElementSelected. The highlight only
   * shows while inspect mode is on; payload handling and the external callback
   * are unaffected.
   */
  const handleElementSelected = useCallback(
    (element: InspectedElement) => {
      if (inspectMode) {
        setPickedHighlight(
          isNumericRect(element.rect)
            ? {
                rect: element.rect,
                selector: element.selector || element.tag,
                innerWidth: element.innerWidth ?? 0,
                innerHeight: element.innerHeight ?? 0,
              }
            : null
        );
      }
      onElementSelected?.(element);
    },
    [inspectMode, onElementSelected]
  );

  // 检查模式关闭时清掉高亮 / Clear the highlight when inspect mode turns off
  useEffect(() => {
    if (!inspectMode) setPickedHighlight(null);
  }, [inspectMode]);

  // 内容重灌（srcDoc / webviewSrc 变化即页面重载）时清掉旧高亮，对齐参考实现
  // 的 frame load 清除 / Clear the stale highlight when the content reloads (a
  // srcDoc or webviewSrc change means a page reload), matching the reference
  // implementation's frame-load clearing.
  useEffect(() => {
    setPickedHighlight(null);
  }, [browserHtmlContent, webviewSrc]);

  // 监听 webview 控制台消息，捕获检查元素事件和滚动事件
  // Listen for webview console messages to capture inspect element events and scroll events
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    const handleConsoleMessage = (event: Event) => {
      const consoleEvent = event as Event & {
        level?: number;
        line?: number;
        message?: string;
        sourceId?: string;
      };
      const message = consoleEvent.message;

      if (typeof message === 'string') {
        // 处理检查元素消息 / Handle inspect element message
        if (message.startsWith(INSPECT_ELEMENT_PREFIX)) {
          const data = parseInspectMessage(message);
          if (data) {
            handleElementSelected(data);
          } else {
            console.warn('[HTMLRenderer] Failed to parse inspect element message');
          }
        }
        // 处理滚动消息 / Handle scroll message
        else if (message.startsWith('__SCROLL_SYNC__') && onScroll) {
          if (isSyncingScrollRef.current) return; // 防止循环 / Prevent loop
          try {
            const jsonStr = message.slice('__SCROLL_SYNC__'.length);
            const data = JSON.parse(jsonStr) as { scrollTop: number; scrollHeight: number; clientHeight: number };
            onScroll(data.scrollTop, data.scrollHeight, data.clientHeight);
          } catch (e) {
            console.warn('[HTMLRenderer] Failed to parse scroll message:', e);
          }
        }
        // 处理内容高度消息 / Handle content height message
        else if (message.startsWith('__CONTENT_HEIGHT__')) {
          try {
            const height = parseInt(message.slice('__CONTENT_HEIGHT__'.length), 10);
            if (!isNaN(height) && height > 0) {
              setWebviewContentHeight(height);
            }
          } catch (e) {
            console.warn('[HTMLRenderer] Failed to parse content height message:', e);
          }
        } else if ((consoleEvent.level ?? 0) >= 2) {
          const isError = (consoleEvent.level ?? 0) >= 3;
          logHtmlPreview(
            isError ? 'error' : 'warn',
            isError ? 'html_preview_console_error' : 'html_preview_console_warning',
            {
              level: consoleEvent.level,
              line: consoleEvent.line,
              message,
              source: summarizePreviewUrl(consoleEvent.sourceId),
            }
          );
        }
      }
    };

    webview.addEventListener('console-message', handleConsoleMessage);

    return () => {
      webview.removeEventListener('console-message', handleConsoleMessage);
    };
  }, [handleElementSelected, onScroll]);

  // 监听 iframe 分支的点选回传消息（postMessage 通道）
  // Listen for picker messages from the iframe branch (postMessage channel)
  // 不校验 event.origin：srcdoc 与宿主页面的其它脚本都可能 postMessage，
  // 只认 type + payload 结构。webview 分支挂这个监听也无害——webview guest
  // 的 self-postMessage 不会到达宿主 window。/ event.origin is intentionally
  // not checked: srcdoc and other host-page scripts may postMessage; only the
  // type + payload shape are trusted. Mounting this in the webview branch is
  // harmless — webview guest self-postMessages never reach the host window.
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (typeof data !== 'object' || data === null) return;
      const record = data as { type?: unknown; payload?: unknown };
      if (record.type !== PICK_ELEMENT_MESSAGE) return;

      const normalized = normalizePickedPayload(record.payload);
      if (normalized) handleElementSelected(normalized);
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [handleElementSelected]);

  // 注入滚动监听脚本 / Inject scroll listener script
  const scrollSyncScript = useMemo(
    () => `
    (function() {
      if (window.__scrollSyncInitialized) return;
      window.__scrollSyncInitialized = true;

      // 发送内容高度 / Send content height
      function sendContentHeight() {
        const scrollHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
        console.log('__CONTENT_HEIGHT__' + scrollHeight);
      }

      // 初始发送 / Initial send
      sendContentHeight();

      // 监听内容变化 / Listen for content changes
      const resizeObserver = new ResizeObserver(sendContentHeight);
      resizeObserver.observe(document.body);

      let scrollTimeout;
      window.addEventListener('scroll', function() {
        clearTimeout(scrollTimeout);
        scrollTimeout = setTimeout(function() {
          const scrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
          const scrollHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
          const clientHeight = window.innerHeight || document.documentElement.clientHeight;
          console.log('__SCROLL_SYNC__' + JSON.stringify({ scrollTop, scrollHeight, clientHeight }));
        }, 16); // ~60fps throttle
      }, { passive: true });
    })();
  `,
    []
  );

  // 注入滚动同步脚本 / Inject scroll sync script
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview || !onScroll) return;

    const injectScrollSync = () => {
      void webview.executeJavaScript(scrollSyncScript).catch(() => {});
    };

    if (webviewLoadedRef.current) {
      injectScrollSync();
    }

    webview.addEventListener('did-finish-load', injectScrollSync);

    return () => {
      webview.removeEventListener('did-finish-load', injectScrollSync);
    };
  }, [scrollSyncScript, onScroll]);

  // 监听外部滚动同步请求 / Listen for external scroll sync requests
  const handleTargetScroll = useCallback((targetPercent: number) => {
    const webview = webviewRef.current;
    if (!webview || !webviewLoadedRef.current) return;

    void webview
      .executeJavaScript(
        `
          (function() {
            const scrollHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
            const clientHeight = window.innerHeight || document.documentElement.clientHeight;
            const targetScroll = ${targetPercent} * (scrollHeight - clientHeight);
            window.scrollTo({ top: targetScroll, behavior: 'auto' });
          })();
        `
      )
      .catch(() => {});
  }, []);
  // 使用外部 containerRef 或内部 divRef / Use external containerRef or internal divRef
  const effectiveContainerRef = containerRef || divRef;
  useScrollSyncTarget(effectiveContainerRef, handleTargetScroll);

  // 监听容器滚动，同步到 webview / Listen to container scroll, sync to webview
  useEffect(() => {
    const container = containerRef?.current || divRef.current;
    if (!container) return;

    const handleContainerScroll = () => {
      if (isSyncingScrollRef.current) return;

      const webview = webviewRef.current;
      if (!webview || !webviewLoadedRef.current) return;

      isSyncingScrollRef.current = true;
      const scrollPercentage = container.scrollTop / (container.scrollHeight - container.clientHeight || 1);

      void webview
        .executeJavaScript(
          `
          (function() {
            const scrollHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
            const clientHeight = window.innerHeight || document.documentElement.clientHeight;
            const targetScroll = ${scrollPercentage} * (scrollHeight - clientHeight);
            window.scrollTo({ top: targetScroll, behavior: 'auto' });
          })();
        `
        )
        .catch(() => {})
        .finally(() => {
          setTimeout(() => {
            isSyncingScrollRef.current = false;
          }, 50);
        });
    };

    container.addEventListener('scroll', handleContainerScroll);
    return () => container.removeEventListener('scroll', handleContainerScroll);
  }, [containerRef]);

  // 计算代理滚动层的高度 / Calculate proxy scroll layer height
  const proxyHeight = webviewContentHeight > 0 ? webviewContentHeight : '100%';

  // 预览视口宽度约束 / Preview viewport width constraint
  // `auto` 跟随面板宽度；固定档位按像素宽模拟手机 / 平板 / 桌面视口，
  // `maxWidth: 100%` 保证窄面板下不会溢出。
  // `auto` follows the panel width; fixed presets emulate phone / tablet / desktop
  // viewports in pixels, while `maxWidth: 100%` prevents overflow on narrow panels.
  const frameStyle: React.CSSProperties = useMemo(
    () => ({
      width: device === 'auto' ? '100%' : `${device}px`,
      maxWidth: '100%',
    }),
    [device]
  );

  /**
   * 点选高亮框的几何：payload 的 rect 是预览视口（iframe/webview 内部）坐标，
   * 按 frame 实际尺寸与回传视口尺寸的比值换算到父层坐标；frame 还没布局或
   * payload 缺视口尺寸时按 1:1 兜底（jsdom 的 clientWidth 恒为 0，也走这里）。
   * Highlight geometry: the payload rect is in preview-viewport (iframe/webview
   * inner) coordinates, rescaled by the ratio between the frame's actual size
   * and the reported viewport size; falls back to 1:1 when the frame has no
   * layout yet or the payload lacks the viewport size (jsdom's clientWidth is
   * always 0 and lands here too).
   */
  const highlightGeometry = useMemo(() => {
    if (!pickedHighlight) return null;
    const frameEl = isElectron ? webviewRef.current : iframeRef.current;
    const frameWidth = frameEl?.clientWidth || 0;
    const frameHeight = frameEl?.clientHeight || 0;
    const scaleX = pickedHighlight.innerWidth && frameWidth ? frameWidth / pickedHighlight.innerWidth : 1;
    const scaleY = pickedHighlight.innerHeight && frameHeight ? frameHeight / pickedHighlight.innerHeight : 1;
    return {
      // offsetLeft/Top 补上 frame 在容器里的居中偏移 / offsetLeft/Top accounts for the frame's centered offset inside the container
      left: (frameEl?.offsetLeft ?? 0) + pickedHighlight.rect.x * scaleX,
      top: (frameEl?.offsetTop ?? 0) + pickedHighlight.rect.y * scaleY,
      width: pickedHighlight.rect.w * scaleX,
      height: pickedHighlight.rect.h * scaleY,
    };
  }, [pickedHighlight, isElectron]);

  // 全屏切换 / Fullscreen toggle
  // 全屏目标是包含工具栏的最外层容器，这样全屏态下仍能切设备宽度、退出全屏。
  // The fullscreen target wraps the toolbar too, so device width and exit stay reachable.
  const toggleFullscreen = useCallback(async () => {
    const root = rootRef.current;
    if (!root) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await root.requestFullscreen();
      }
    } catch {
      // 浏览器拒绝全屏时忽略 / Ignore when the browser rejects the request
    }
  }, []);

  // 监听 fullscreenchange，让 Esc 退出时图标与状态同步
  // Listen to fullscreenchange so the icon follows Esc-exits as well
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === rootRef.current);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  return (
    <div
      ref={rootRef}
      // 全屏容器必须不透明，否则宿主页面会从透明区域透出来 / The fullscreen container must stay opaque, or the host page shows through
      className={`flex h-full w-full flex-col ${currentTheme === 'dark' ? 'bg-1' : 'bg-white'}`}
    >
      {/* 预览工具栏：设备宽度切换 + 全屏 / Preview toolbar: device width + fullscreen */}
      <div className='flex h-32px shrink-0 items-center justify-between gap-8px overflow-x-auto px-8px bg-2 border-b border-solid border-b-b-base'>
        <Radio.Group
          type='button'
          size='mini'
          value={device}
          onChange={(value: RadioGroupProps['value']) => setDevice(value as PreviewDevice)}
          aria-label={t('preview.html.deviceLabel')}
        >
          {DEVICE_OPTIONS.map((option) => (
            <Radio key={option.value} value={option.value}>
              {t(option.labelKey)}
              {option.width !== undefined && <span className='ml-4px text-t-secondary'>{option.width}</span>}
            </Radio>
          ))}
        </Radio.Group>
        <Button
          type='text'
          size='mini'
          icon={
            isFullscreen ? <OffScreen size='16' fill='currentColor' /> : <FullScreen size='16' fill='currentColor' />
          }
          title={isFullscreen ? t('preview.html.exitFullscreen') : t('preview.html.fullscreen')}
          aria-label={isFullscreen ? t('preview.html.exitFullscreen') : t('preview.html.fullscreen')}
          onClick={() => {
            void toggleFullscreen();
          }}
        />
      </div>

      <div
        ref={containerRef || divRef}
        className={`relative min-h-0 w-full flex-1 overflow-auto ${currentTheme === 'dark' ? 'bg-bg-1' : 'bg-white'}`}
      >
        {isElectron ? (
          <>
            {/* 代理滚动层：撑出可滚动高度 / Proxy scroll layer: provides the scrollable height */}
            {/* 宽度保持 100%：它只负责高度，设备宽度由 webview 自己承担 */}
            {/* Width stays 100%: it only provides height, the device width is the webview's own job */}
            <div style={{ height: proxyHeight, width: '100%', pointerEvents: 'none' }} />
            {/* webview 固定在容器顶部 / webview fixed at container top */}
            {/* key 确保内容改变时 webview 重新挂载 / key ensures webview remounts when content changes */}
            <webview
              key={webviewSrc}
              ref={webviewRef}
              src={webviewSrc}
              className='border-0'
              style={{
                display: 'inline-flex',
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                height: '100%',
                // 固定宽度时左右 auto 外边距把 webview 居中 / auto side margins center a fixed-width webview
                marginLeft: 'auto',
                marginRight: 'auto',
                ...frameStyle,
              }}
              webpreferences='allowRunningInsecureContent, javascript=yes'
            />
          </>
        ) : (
          <iframe
            ref={iframeRef}
            srcDoc={browserHtmlContent}
            className='h-full border-0'
            style={{
              display: 'block',
              height: '100%',
              // 固定宽度时居中显示 / Center the frame when a fixed width is picked
              marginLeft: 'auto',
              marginRight: 'auto',
              ...frameStyle,
            }}
            sandbox='allow-scripts allow-same-origin allow-forms allow-popups allow-modals'
          />
        )}
        {/* 点选高亮框：画在 frame 外层的父容器上（容器本身 relative，frame 的居中偏移
            已由 offsetLeft/Top 补齐），z-index 压过 webview，pointer-events:none 不拦点击。
            Picked-element highlight: drawn on the parent container (already
            `relative`; the frame's centered offset is folded in via
            offsetLeft/Top). z-index keeps it above the webview and
            pointer-events:none keeps preview clicks flowing. */}
        {inspectMode && pickedHighlight && highlightGeometry ? (
          <div
            data-testid='picked-highlight'
            className='pointer-events-none absolute z-10 rd-2px border-2 border-solid border-primary'
            style={{
              // 行内再兜一层定位与穿透 / Belt-and-braces inline positioning and pass-through
              position: 'absolute',
              pointerEvents: 'none',
              left: highlightGeometry.left,
              top: highlightGeometry.top,
              width: highlightGeometry.width,
              height: highlightGeometry.height,
              // 语义 token 的淡色填充 / Translucent fill from the semantic primary token
              background: 'rgba(var(--primary-6), 0.08)',
            }}
          >
            <span className='absolute -top-20px left-0 whitespace-nowrap rd-3px bg-primary px-6px py-1px text-11px font-mono text-white'>
              {pickedHighlight.selector}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default HTMLRenderer;
