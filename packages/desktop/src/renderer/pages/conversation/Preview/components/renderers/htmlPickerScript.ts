/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 点选到的元素信息 / The picked element payload
 *
 * 字段取自 prototype-design 的 `elementPicker.ts`（selector / tagName / html / text / style /
 * path / id / className / openTag / ancestors / textSnippet / rect / innerWidth / innerHeight），
 * 另外补上 badouwork 现有 `InspectedElement.tag` 的简化选择器（`tag#id.class`）——
 * `addDomSnippet` 依赖这个字段。
 */
export type PickedElement = {
  /** 元素完整 HTML（截断 4000） */
  html: string;
  /** 简化选择器 `tag#id.class`（现有语义，保持兼容） */
  tag: string;
  /** 完整 CSS 选择器 */
  selector: string;
  /** 元素标签名（小写） */
  tagName: string;
  /** 元素文本（截断 500） */
  text: string;
  /** 计算样式 */
  style: Record<string, string>;
  /** 祖先链描述 */
  path: string;
  /** 元素 id */
  id: string;
  /** 元素 class（空格分隔） */
  className: string;
  /** 开标签（便于在源码里定位） */
  openTag: string;
  /** 结构化祖先链 */
  ancestors: Array<{ tag: string; id: string; className: string }>;
  /** 单行文本摘要（截断 60） */
  textSnippet: string;
  /** 元素在预览内的矩形 */
  rect: { x: number; y: number; w: number; h: number };
  /** 预览视口尺寸 */
  innerWidth: number;
  innerHeight: number;
};

/** webview 通道的消息前缀（Electron console-message 捕获） */
export const INSPECT_ELEMENT_PREFIX = '__INSPECT_ELEMENT__';
/** iframe 通道的消息类型（postMessage） */
export const PICK_ELEMENT_MESSAGE = 'proto-element-picked';

/** 点选成功后的页面内提示（沿用现有实现） */
const DEFAULT_COPY_SUCCESS = '✓ Copied HTML snippet';

/** 点选脚本的入参 */
export type PickerScriptOptions = {
  /** 是否开启点选 */
  enabled: boolean;
  /** 点选成功后的提示文案 */
  copySuccess?: string;
};

/**
 * 注入脚本用字符串数组拼接，不走模板字符串嵌套。
 * 脚本最终会被塞进 iframe srcdoc 或 webview 的 executeJavaScript，嵌套模板字符串的转义坑
 * 在这里很容易踩（现有 `htmlInspectScript.ts` 就踩过）——用数组拼接后，正则里的 `\s` 只需写成
 * `\\s`，整段 CSS 用 `JSON.stringify` 注入，不用手工拼引号。
 */

/** hover 高亮框的样式：注入的是第三方页面，拿不到主题 token，只能写死颜色 */
const OVERLAY_CSS = [
  '.inspect-overlay {',
  '  position: fixed;',
  '  pointer-events: none;',
  '  background: rgba(59, 130, 246, 0.1);',
  '  border: 2px solid #3b82f6;',
  '  z-index: 999999;',
  '  transition: all 0.1s ease;',
  '}',
].join('\n');

/** 点选成功的绿色通知样式（同上，注入第三方页面，只能写死颜色） */
const NOTIFICATION_CSS = [
  'position: fixed;',
  // 通知条不能拦截页面点击，也不能被点选选中（旧 htmlInspectScript 没加，这里补上）
  'pointer-events: none;',
  'top: 20px;',
  'right: 20px;',
  'background: #10b981;',
  'color: white;',
  'padding: 12px 20px;',
  'border-radius: 6px;',
  'font-size: 14px;',
  'z-index: 1000000;',
  'box-shadow: 0 4px 6px rgba(0,0,0,0.1);',
].join('\n');

/**
 * 清理段：每次注入前先把上一次的样式、浮层与监听器摘掉，
 * 否则 webview 里重复执行脚本会叠加多层 overlay。
 */
const CLEANUP_LINES: string[] = [
  '(function () {',
  '  // 移除旧的点选样式与浮层 / Remove old inspect styles and overlay',
  '  var oldStyle = document.getElementById("inspect-mode-style");',
  '  if (oldStyle) oldStyle.remove();',
  '  var oldOverlay = document.getElementById("inspect-mode-overlay");',
  '  if (oldOverlay) oldOverlay.remove();',
  '  var oldMenu = document.getElementById("inspect-mode-menu");',
  '  if (oldMenu) oldMenu.remove();',
  '  // 移除旧的监听器 / Remove old event listeners',
  '  var oldListeners = window.__inspectModeListeners || {};',
  '  if (oldListeners.mousemove) {',
  '    document.removeEventListener("mousemove", oldListeners.mousemove);',
  '  }',
  '  if (oldListeners.click) {',
  '    // 旧脚本注册在冒泡阶段、新的注册在捕获阶段，摘除时两个都要试 / Both phases',
  '    document.removeEventListener("click", oldListeners.click);',
  '    document.removeEventListener("click", oldListeners.click, true);',
  '  }',
  '  window.__inspectModeListeners = null;',
];

/** 关闭点选：恢复光标后直接返回，不再注入点击逻辑 */
const DISABLE_LINES: string[] = [
  '',
  '  // 关闭点选：恢复光标 / Inspect mode off: restore cursor',
  '  document.body.style.cursor = "";',
  '  return;',
  '})();',
];

/**
 * 开启点选时的注入内容。
 *
 * 两部分合在一段脚本里：
 * 1. prototype-design 的元素拾取（`buildSelector` / `buildPath` / `pickStyle` / `openTagOf` /
 *    `ancestorsOf` 五个函数原样移植），点击后回传结构信息；
 * 2. badouwork 现有的 hover 高亮（overlay 跟随鼠标 + crosshair 光标），鼠标移上去就高亮。
 */
function buildEnabledLines(copySuccess: string): string[] {
  return [
    '',
    '  // 点选模式：注入高亮样式 / Inspect mode: inject overlay styles',
    '  const style = document.createElement("style");',
    '  style.id = "inspect-mode-style";',
    '  style.textContent = ' + JSON.stringify(OVERLAY_CSS) + ';',
    '  document.head.appendChild(style);',
    '',
    '  // 创建高亮浮层 / Create highlight overlay',
    '  const overlay = document.createElement("div");',
    '  overlay.id = "inspect-mode-overlay";',
    '  overlay.className = "inspect-overlay";',
    '  overlay.style.display = "none";',
    '  document.body.appendChild(overlay);',
    '',
    '  let currentElement = null;',
    '',
    '  // 提示通知 / Show notification',
    '  const showNotification = (message) => {',
    '    const notification = document.createElement("div");',
    '    notification.textContent = message;',
    '    notification.style.cssText = ' + JSON.stringify(NOTIFICATION_CSS) + ';',
    '    document.body.appendChild(notification);',
    '    setTimeout(() => notification.remove(), 2000);',
    '  };',
    '',
    '  // 鼠标移动时高亮元素 / Highlight element on mouse move',
    '  const handleMouseMove = (e) => {',
    '    const element = document.elementFromPoint(e.clientX, e.clientY);',
    '    if (element && element !== currentElement && element !== overlay) {',
    '      currentElement = element;',
    '      const rect = element.getBoundingClientRect();',
    '      overlay.style.display = "block";',
    '      overlay.style.left = rect.left + "px";',
    '      overlay.style.top = rect.top + "px";',
    '      overlay.style.width = rect.width + "px";',
    '      overlay.style.height = rect.height + "px";',
    '    }',
    '  };',
    '',
    '  function isUnique(el) {',
    '    var parent = el.parentElement;',
    '    if (!parent) return false;',
    '    var siblings = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === el.tagName; });',
    '    return siblings.length === 1;',
    '  }',
    '  function buildSelector(el) {',
    '    if (el.id) return "#" + CSS.escape(el.id);',
    '    var parts = [];',
    '    var node = el;',
    '    while (node && node.nodeType === 1 && parts.length < 6) {',
    '      var selector = node.tagName.toLowerCase();',
    '      if (node.id) { parts.unshift("#" + CSS.escape(node.id)); break; }',
    '      var classes = (node.getAttribute("class") || "").trim().split(/\\s+/).filter(Boolean).slice(0, 2);',
    '      if (classes.length && isUnique(node)) {',
    '        selector += "." + classes.map(function (c) { return CSS.escape(c); }).join(".");',
    '      } else if (node.parentElement) {',
    '        var siblings = Array.prototype.filter.call(node.parentElement.children, function (c) { return c.tagName === node.tagName; });',
    '        if (siblings.length > 1) {',
    '          selector += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";',
    '        }',
    '      }',
    '      parts.unshift(selector);',
    '      node = node.parentElement;',
    '    }',
    '    return parts.join(" > ");',
    '  }',
    '  function buildPath(el) {',
    '    var parts = [];',
    '    var node = el;',
    '    while (node && node.nodeType === 1 && parts.length < 5) {',
    '      var name = node.tagName.toLowerCase();',
    '      if (node.id) { parts.unshift(name + "#" + node.id); break; }',
    '      if (node.classList && node.classList.length) {',
    '        name += "." + Array.prototype.slice.call(node.classList).slice(0, 2).join(".");',
    '      }',
    '      parts.unshift(name);',
    '      node = node.parentElement;',
    '    }',
    '    return parts.join(" > ");',
    '  }',
    '  function pickStyle(el) {',
    '    var cs = window.getComputedStyle(el);',
    '    return {',
    '      display: cs.display,',
    '      position: cs.position,',
    '      color: cs.color,',
    '      background: cs.backgroundColor,',
    '      "font-size": cs.fontSize,',
    '      "font-weight": cs.fontWeight,',
    '      padding: cs.padding,',
    '      margin: cs.margin,',
    '      "border-radius": cs.borderRadius,',
    '      border: cs.border,',
    '      width: cs.width,',
    '      height: cs.height',
    '    };',
    '  }',
    '  function openTagOf(el) {',
    '    var html = el.outerHTML || "";',
    '    var end = html.indexOf(">");',
    '    return end > 0 ? html.slice(0, end + 1) : "";',
    '  }',
    '  function ancestorsOf(el) {',
    '    var list = [];',
    '    var node = el;',
    '    while (node && node.nodeType === 1 && list.length < 8) {',
    '      list.unshift({',
    '        tag: node.tagName.toLowerCase(),',
    '        id: node.id || "",',
    '        className: (node.getAttribute("class") || "").trim()',
    '      });',
    '      node = node.parentElement;',
    '    }',
    '    return list;',
    '  }',
    '  // 简化选择器 tag#id.class（取第一个 class）——badouwork 现有 tag 字段的语义',
    '  function buildTag(el) {',
    '    var tagName = el.tagName.toLowerCase();',
    '    var id = el.id ? "#" + CSS.escape(el.id) : "";',
    '    var firstClass = (el.getAttribute("class") || "").trim().split(/\\s+/).filter(Boolean)[0];',
    '    var className = firstClass ? "." + CSS.escape(firstClass) : "";',
    '    return tagName + id + className;',
    '  }',
    '',
    '  const handleClick = (e) => {',
    '    e.preventDefault();',
    '    e.stopPropagation();',
    '    const el = e.target;',
    '    if (!el || el.nodeType !== 1) return;',
    '    const rect = el.getBoundingClientRect();',
    '    const payload = {',
    '      selector: buildSelector(el),',
    '      tag: buildTag(el),',
    '      tagName: el.tagName.toLowerCase(),',
    '      html: el.outerHTML.slice(0, 4000),',
    '      text: (el.innerText || "").trim().slice(0, 500),',
    '      style: pickStyle(el),',
    '      path: buildPath(el),',
    '      id: el.id || "",',
    '      className: (el.getAttribute("class") || "").trim(),',
    '      openTag: openTagOf(el),',
    '      ancestors: ancestorsOf(el),',
    '      textSnippet: (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 60),',
    '      rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },',
    '      innerWidth: window.innerWidth,',
    '      innerHeight: window.innerHeight',
    '    };',
    '    // 双通道回传 / Dual channel: webview console-message + iframe postMessage',
    '    console.log(' + JSON.stringify(INSPECT_ELEMENT_PREFIX) + ' + JSON.stringify(payload));',
    '    parent.postMessage({ type: ' + JSON.stringify(PICK_ELEMENT_MESSAGE) + ', payload: payload }, "*");',
    '    showNotification(' + JSON.stringify(copySuccess) + ');',
    '  };',
    '',
    '  // 添加事件监听 / Add event listeners',
    '  document.addEventListener("mousemove", handleMouseMove);',
    '  document.addEventListener("click", handleClick, true);',
    '',
    '  // 保存监听器引用以便后续移除 / Save listener references for later removal',
    '  window.__inspectModeListeners = {',
    '    mousemove: handleMouseMove,',
    '    click: handleClick',
    '  };',
    '',
    '  // 修改鼠标样式 / Change cursor style',
    '  document.body.style.cursor = "crosshair";',
    '})();',
  ];
}

/**
 * 生成 HTML 预览的点选脚本。
 *
 * 脚本产物是**纯 JS**（不含 `<script>` 标签），调用方按注入渠道自己包壳：
 * webview 走 `executeJavaScript`，iframe srcdoc 走 `<script>` 包裹后插到 `</body>` 之前。
 * 之所以不自带标签，是为了能直接用 `new Function(script)` 做语法校验——
 * 脚本是注入进页面跑的，语法错误不会报错，只会让点选静默失效。
 *
 * @param options 开关与提示文案
 * @returns 可直接执行的脚本字符串
 */
export function generatePickerScript(options: PickerScriptOptions): string {
  const copySuccess = options.copySuccess ?? DEFAULT_COPY_SUCCESS;
  const lines = [...CLEANUP_LINES];
  if (options.enabled) {
    lines.push(...buildEnabledLines(copySuccess));
  } else {
    lines.push(...DISABLE_LINES);
  }
  return lines.join('\n');
}
