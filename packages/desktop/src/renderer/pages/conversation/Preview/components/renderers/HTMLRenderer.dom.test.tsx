/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';

const writeRendererLogInvoke = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: {
      getImageBase64: { invoke: vi.fn(() => Promise.resolve('')) },
      readFile: { invoke: vi.fn(() => Promise.resolve('')) },
    },
    application: {
      writeRendererLog: { invoke: writeRendererLogInvoke },
    },
  },
}));

// 打字动画直接透传内容，保证 srcDoc 断言的确定性
// Pass content straight through so srcDoc assertions are deterministic
vi.mock('@/renderer/hooks/chat/useTypingAnimation', () => ({
  useTypingAnimation: ({ content }: { content: string }) => ({ displayedContent: content, isAnimating: false }),
}));

import HTMLRenderer, {
  parseInspectMessage,
} from '@/renderer/pages/conversation/Preview/components/renderers/HTMLRenderer';
import {
  INSPECT_ELEMENT_PREFIX,
  PICK_ELEMENT_MESSAGE,
} from '@/renderer/pages/conversation/Preview/components/renderers/htmlPickerScript';

/**
 * dom setup 给 window.electronAPI 塞了 mock（tests/vitest.dom.setup.ts），
 * 不删掉的话 HTMLRenderer 会走 Electron webview 分支而不是 iframe 分支。
 * The dom setup injects a window.electronAPI mock (tests/vitest.dom.setup.ts);
 * remove it so HTMLRenderer takes the browser iframe branch.
 */
function forceBrowserBranch(): void {
  Reflect.deleteProperty(window, 'electronAPI');
}

/**
 * 取工具栏里的设备单选组 / Get the device radio group from the toolbar
 * Arco 的 type='button' 组渲染成 role="radiogroup"。/
 * Arco renders a `type="button"` group as role="radiogroup".
 */
function deviceGroup(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[role="radiogroup"]');
}

/**
 * 按文案点击某个设备档位 / Click a device option by its rendered label
 * Arco 的 input 是视觉隐藏的，点击交给 label 处理。/
 * Arco hides the real input; the click must go through the label.
 */
function clickDeviceOption(container: HTMLElement, label: string): void {
  const labels = Array.from(container.querySelectorAll('.arco-radio-button'));
  const target = labels.find((el) => el.textContent?.includes(label));
  if (!target) throw new Error(`device option not found: ${label}`);
  fireEvent.click(target);
}

describe('HTMLRenderer iframe branch (browser)', () => {
  beforeEach(() => {
    forceBrowserBranch();
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'electronAPI');
    vi.clearAllMocks();
  });

  it('injects the picker script into srcDoc only when inspect mode is on', () => {
    const html = '<html><body><h1>Hi</h1></body></html>';

    const withInspect = render(<HTMLRenderer content={html} inspectMode />);
    const iframe = withInspect.container.querySelector('iframe');
    // 用 toBeTruthy 而非 jest-dom 的 toBeInTheDocument：根 tsconfig 不含 jest-dom 类型扩展
    // toBeTruthy instead of jest-dom's toBeInTheDocument: no jest-dom types in the root tsconfig
    expect(iframe).toBeTruthy();
    const srcDoc = iframe?.getAttribute('srcdoc') ?? '';
    expect(srcDoc).toContain(PICK_ELEMENT_MESSAGE);
    // 脚本插在最后一个 </body> 之前 / Script injected before the last </body>
    const scriptStart = srcDoc.indexOf('<script>');
    expect(scriptStart).toBeGreaterThan(-1);
    expect(scriptStart).toBeLessThan(srcDoc.lastIndexOf('</body>'));
    withInspect.unmount();

    const withoutInspect = render(<HTMLRenderer content={html} />);
    const plainSrcDoc = withoutInspect.container.querySelector('iframe')?.getAttribute('srcdoc') ?? '';
    expect(plainSrcDoc).not.toContain(PICK_ELEMENT_MESSAGE);
    expect(plainSrcDoc).not.toContain('<script>');
    withoutInspect.unmount();
  });

  it('calls onElementSelected when a picker postMessage arrives', async () => {
    const onElementSelected = vi.fn();
    render(<HTMLRenderer content='<h1>x</h1>' onElementSelected={onElementSelected} />);

    window.postMessage({ type: PICK_ELEMENT_MESSAGE, payload: { html: '<b>hi</b>', tag: 'b', selector: 'b' } }, '*');

    await waitFor(() => expect(onElementSelected).toHaveBeenCalledTimes(1));
    expect(onElementSelected.mock.calls[0]?.[0]).toMatchObject({ html: '<b>hi</b>', tag: 'b', selector: 'b' });
  });

  it('ignores unrelated postMessage traffic', async () => {
    const onElementSelected = vi.fn();
    render(<HTMLRenderer content='<h1>x</h1>' onElementSelected={onElementSelected} />);

    // postMessage 按序处理：正通道最后发，它被回调时杂音必已消化
    // postMessages are handled in order: the real message goes last, so by the
    // time the callback fires every noise message has been processed too
    window.postMessage({ type: 'other' }, '*');
    window.postMessage('plain string', '*');
    window.postMessage(null, '*');
    window.postMessage({ type: PICK_ELEMENT_MESSAGE, payload: { html: 'h', tag: 't' } }, '*');

    await waitFor(() => expect(onElementSelected).toHaveBeenCalledTimes(1));
  });

  it('falls back to empty html/tag when the payload omits them', async () => {
    const onElementSelected = vi.fn();
    render(<HTMLRenderer content='<h1>x</h1>' onElementSelected={onElementSelected} />);

    window.postMessage({ type: PICK_ELEMENT_MESSAGE, payload: { selector: 'div' } }, '*');

    await waitFor(() => expect(onElementSelected).toHaveBeenCalledTimes(1));
    expect(onElementSelected.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ html: '', tag: '', selector: 'div' })
    );
  });
});

describe('HTMLRenderer picked highlight (iframe postMessage)', () => {
  /** 带完整点选字段的 payload / Payload with the full picker field set */
  const pickedPayload = {
    html: '<b>hi</b>',
    tag: 'b#hero',
    selector: 'body > b#hero',
    rect: { x: 12, y: 30, w: 40, h: 20 },
    innerWidth: 800,
    innerHeight: 600,
  };

  const dispatchPick = (): void => {
    window.postMessage({ type: PICK_ELEMENT_MESSAGE, payload: pickedPayload }, '*');
  };

  beforeEach(() => {
    forceBrowserBranch();
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'electronAPI');
    vi.clearAllMocks();
  });

  it('draws the highlight box with the selector label and still calls onElementSelected', async () => {
    const onElementSelected = vi.fn();
    const { container } = render(
      <HTMLRenderer content='<h1>x</h1>' inspectMode onElementSelected={onElementSelected} />
    );

    expect(container.querySelector('[data-testid="picked-highlight"]')).toBeNull();

    dispatchPick();

    const highlight = await waitFor(() => {
      const el = container.querySelector('[data-testid="picked-highlight"]');
      if (!el) throw new Error('picked-highlight not rendered');
      return el as HTMLElement;
    });
    expect(onElementSelected).toHaveBeenCalledTimes(1);
    expect(onElementSelected.mock.calls[0]?.[0]).toMatchObject({
      html: '<b>hi</b>',
      tag: 'b#hero',
      selector: 'body > b#hero',
    });

    // 标签展示 selector 文本 / The label carries the selector text
    expect(highlight.textContent).toBe('body > b#hero');

    // 高亮样式存在：定位与穿透走行内 style（jsdom 不加载 UnoCSS 产物，类名只断言存在）
    // Highlight styling: positioning and pass-through are inline styles (jsdom
    // never loads the UnoCSS output, so classes are only asserted to exist)
    expect(highlight.style.pointerEvents).toBe('none');
    expect(highlight.style.position).toBe('absolute');
    expect(highlight.className).toContain('pointer-events-none');
    // 颜色走语义 token，不硬编码 hex / Colors come from semantic tokens, no hardcoded hex
    expect(highlight.style.background).toContain('var(--primary-6)');
    expect(highlight.className).toContain('border-primary');
    // jsdom 的 clientWidth 恒为 0，scale 按 1 兜底，rect 原样换算
    // jsdom clientWidth is always 0, so scale falls back to 1 and the rect maps through as-is
    expect(highlight.style.left).toBe('12px');
    expect(highlight.style.top).toBe('30px');
    expect(highlight.style.width).toBe('40px');
    expect(highlight.style.height).toBe('20px');
  });

  it('falls back to the tag when the payload carries no selector', async () => {
    const { container } = render(<HTMLRenderer content='<h1>x</h1>' inspectMode />);

    window.postMessage(
      {
        type: PICK_ELEMENT_MESSAGE,
        payload: { tag: 'b#hero', rect: pickedPayload.rect, innerWidth: 800, innerHeight: 600 },
      },
      '*'
    );

    const highlight = await waitFor(() => {
      const el = container.querySelector('[data-testid="picked-highlight"]');
      if (!el) throw new Error('picked-highlight not rendered');
      return el as HTMLElement;
    });
    expect(highlight.textContent).toBe('b#hero');
  });

  it('does not draw the highlight when inspect mode is off', async () => {
    const onElementSelected = vi.fn();
    const { container } = render(<HTMLRenderer content='<h1>x</h1>' onElementSelected={onElementSelected} />);

    dispatchPick();

    await waitFor(() => expect(onElementSelected).toHaveBeenCalledTimes(1));
    // 外部回调照常触发，但父层不出高亮框 / The external callback still fires, but no highlight box appears
    expect(container.querySelector('[data-testid="picked-highlight"]')).toBeNull();
  });

  it('clears the highlight when inspect mode turns off', async () => {
    const { container, rerender } = render(<HTMLRenderer content='<h1>x</h1>' inspectMode />);

    dispatchPick();
    await waitFor(() => expect(container.querySelector('[data-testid="picked-highlight"]')).toBeTruthy());

    rerender(<HTMLRenderer content='<h1>x</h1>' />);
    expect(container.querySelector('[data-testid="picked-highlight"]')).toBeNull();
  });

  it('clears the highlight when the preview content is re-injected', async () => {
    const { container, rerender } = render(<HTMLRenderer content='<h1>x</h1>' inspectMode />);

    dispatchPick();
    await waitFor(() => expect(container.querySelector('[data-testid="picked-highlight"]')).toBeTruthy());

    // 内容变化重新生成 srcDoc，旧高亮必须失效 / Content change regenerates srcDoc and the stale highlight must go
    rerender(<HTMLRenderer content='<h1>y</h1>' inspectMode />);
    expect(container.querySelector('[data-testid="picked-highlight"]')).toBeNull();
  });
});

describe('parseInspectMessage', () => {
  const payload = { html: '<b>hi</b>', tag: 'b', selector: 'b' };

  it('parses a prefixed JSON message into the full payload', () => {
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + JSON.stringify(payload))).toEqual(payload);
  });

  it('returns null when the prefix matches but the JSON is malformed', () => {
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + '{not-json')).toBeNull();
  });

  it('returns null when the prefix is missing', () => {
    expect(parseInspectMessage(JSON.stringify(payload))).toBeNull();
  });

  it('returns null when the parsed payload is not an object', () => {
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + 'null')).toBeNull();
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + '42')).toBeNull();
  });

  it('fills html/tag defaults when they are missing or not strings', () => {
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + JSON.stringify({ selector: 'div' }))).toEqual({
      selector: 'div',
      html: '',
      tag: '',
    });
    expect(parseInspectMessage(INSPECT_ELEMENT_PREFIX + JSON.stringify({ html: 7, tag: null }))).toEqual({
      html: '',
      tag: '',
    });
  });
});

describe('HTMLRenderer webview branch (Electron)', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'electronAPI');
    Reflect.deleteProperty(HTMLElement.prototype, 'executeJavaScript');
    vi.clearAllMocks();
  });

  it('injects the picker script via executeJavaScript on did-finish-load', async () => {
    // jsdom 的 webview 是 HTMLUnknownElement，继承 HTMLElement —— 在原型上挂 stub
    // jsdom's webview is an HTMLUnknownElement inheriting HTMLElement — stub on the prototype
    const executeJavaScript = vi.fn<(code: string) => Promise<void>>().mockResolvedValue(undefined);
    (HTMLElement.prototype as unknown as { executeJavaScript: typeof executeJavaScript }).executeJavaScript =
      executeJavaScript;
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });

    const { container } = render(<HTMLRenderer content='<h1>Test</h1>' inspectMode />);
    const webview = container.querySelector('webview');
    expect(webview).toBeTruthy();

    webview?.dispatchEvent(new Event('did-finish-load'));

    await waitFor(() => expect(executeJavaScript).toHaveBeenCalled());
    const injected = executeJavaScript.mock.calls[0]?.[0] ?? '';
    expect(injected).toContain(INSPECT_ELEMENT_PREFIX);
    expect(injected).toContain(PICK_ELEMENT_MESSAGE);
  });

  it('applies the selected device width to the webview across every preset', () => {
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });

    const presets: { label: string; width: string }[] = [
      { label: 'Mobile', width: '375px' },
      { label: 'Tablet', width: '768px' },
      { label: 'Desktop', width: '1440px' },
      { label: 'Auto', width: '100%' },
    ];

    const { container } = render(<HTMLRenderer content='<h1>Test</h1>' />);
    const webview = container.querySelector('webview') as HTMLElement | null;
    expect(webview).toBeTruthy();

    // auto 是初始档 / auto is the initial preset
    expect(webview?.style.width).toBe('100%');
    expect(webview?.style.maxWidth).toBe('100%');

    for (const preset of presets) {
      clickDeviceOption(container, preset.label);
      expect(webview?.style.width).toBe(preset.width);
    }
  });

  it('draws the highlight box from the webview console-message channel', async () => {
    const executeJavaScript = vi.fn<(code: string) => Promise<void>>().mockResolvedValue(undefined);
    (HTMLElement.prototype as unknown as { executeJavaScript: typeof executeJavaScript }).executeJavaScript =
      executeJavaScript;
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });

    const onElementSelected = vi.fn();
    const { container } = render(
      <HTMLRenderer content='<h1>Test</h1>' inspectMode onElementSelected={onElementSelected} />
    );

    const webview = container.querySelector('webview');
    expect(webview).toBeTruthy();

    // 直接派发 console-message，模拟页面内点选回传 / Dispatch console-message directly to emulate an in-page pick
    const message =
      INSPECT_ELEMENT_PREFIX +
      JSON.stringify({
        html: '<b>hi</b>',
        tag: 'b#hero',
        selector: 'body > b#hero',
        rect: { x: 5, y: 8, w: 30, h: 15 },
        innerWidth: 800,
        innerHeight: 600,
      });
    webview?.dispatchEvent(
      Object.assign(new Event('console-message'), { message, level: 1, line: 1, sourceId: 'main' })
    );

    await waitFor(() => expect(onElementSelected).toHaveBeenCalledTimes(1));
    const highlight = container.querySelector('[data-testid="picked-highlight"]');
    expect(highlight).toBeTruthy();
    expect(highlight?.textContent).toBe('body > b#hero');
    // 与 iframe 分支同一兜底换算 / Same fallback rescaling as the iframe branch
    expect((highlight as HTMLElement).style.left).toBe('5px');
    expect((highlight as HTMLElement).style.top).toBe('8px');
    expect((highlight as HTMLElement).style.width).toBe('30px');
    expect((highlight as HTMLElement).style.height).toBe('15px');
  });
});

describe('HTMLRenderer toolbar (device switch + fullscreen)', () => {
  /** 全屏 API 的可配置 stub 状态 / Configurable stub state for the fullscreen API */
  let fullscreenElement: Element | null;

  const installFullscreenStubs = (): {
    requestFullscreen: ReturnType<typeof vi.fn<() => Promise<void>>>;
    exitFullscreen: ReturnType<typeof vi.fn<() => Promise<void>>>;
  } => {
    // jsdom 完全没有全屏 API，逐个补上 / jsdom ships no fullscreen API at all; stub each piece
    const requestFullscreen = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    HTMLDivElement.prototype.requestFullscreen = requestFullscreen;
    document.exitFullscreen = exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });
    return { requestFullscreen, exitFullscreen };
  };

  beforeEach(() => {
    forceBrowserBranch();
    fullscreenElement = null;
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'electronAPI');
    delete HTMLDivElement.prototype.requestFullscreen;
    Reflect.deleteProperty(document, 'exitFullscreen');
    Reflect.deleteProperty(document, 'fullscreenElement');
    vi.clearAllMocks();
  });

  it('renders a device radio group with the four presets', () => {
    const { container } = render(<HTMLRenderer content='<h1>x</h1>' />);

    const group = deviceGroup(container);
    expect(group).toBeTruthy();

    const options = Array.from(container.querySelectorAll('.arco-radio-button'));
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Auto'),
      expect.stringContaining('Mobile'),
      expect.stringContaining('Tablet'),
      expect.stringContaining('Desktop'),
    ]);
    expect(options.map((option) => option.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('375'), expect.stringContaining('1440')])
    );
  });

  it('switches iframe width by device preset without touching srcDoc', () => {
    const { container } = render(<HTMLRenderer content='<html><body><h1>x</h1></body></html>' />);
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();

    // auto 是初始档 / auto is the initial preset
    expect(iframe?.style.width).toBe('100%');
    expect(iframe?.style.maxWidth).toBe('100%');

    const srcDocBefore = iframe?.getAttribute('srcdoc') ?? '';

    clickDeviceOption(container, 'Mobile');
    expect(iframe?.style.width).toBe('375px');

    clickDeviceOption(container, 'Desktop');
    expect(iframe?.style.width).toBe('1440px');

    // 设备切换只改宽度（响应式重排），不重灌 srcDoc / Switching devices only changes
    // the width (responsive reflow); srcDoc must not be re-injected
    expect(iframe?.getAttribute('srcdoc')).toBe(srcDocBefore);
  });

  it('requests fullscreen on the toolbar-bearing root and syncs state via fullscreenchange', () => {
    const { requestFullscreen } = installFullscreenStubs();

    const { container } = render(<HTMLRenderer content='<h1>x</h1>' />);
    const root = container.firstElementChild as HTMLElement | null;
    expect(root).toBeTruthy();

    const fullscreenButton = container.querySelector('button[aria-label]') as HTMLButtonElement | null;
    expect(fullscreenButton).toBeTruthy();
    const idleLabel = fullscreenButton?.getAttribute('aria-label') ?? '';
    expect(idleLabel).toBeTruthy();

    fireEvent.click(fullscreenButton as HTMLButtonElement);
    // 全屏目标必须是带工具栏的最外层根节点 / The fullscreen target must be the outer root
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(requestFullscreen.mock.instances[0]).toBe(root);

    // 浏览器随后广播 fullscreenchange，状态要跟上 / The browser then broadcasts
    // fullscreenchange; component state must follow
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(fullscreenButton?.getAttribute('aria-label')).not.toBe(idleLabel);

    // Esc 退出同样靠事件同步 / Esc-exit is synced through the same event
    act(() => {
      fullscreenElement = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(fullscreenButton?.getAttribute('aria-label')).toBe(idleLabel);
  });

  it('exits fullscreen through the API when already fullscreen', () => {
    const { exitFullscreen } = installFullscreenStubs();
    fullscreenElement = null;

    const { container } = render(<HTMLRenderer content='<h1>x</h1>' />);
    const fullscreenButton = container.querySelector('button[aria-label]') as HTMLButtonElement;
    expect(fullscreenButton).toBeTruthy();

    // 进入全屏态 / enter fullscreen state first
    const root = container.firstElementChild as HTMLElement;
    act(() => {
      fullscreenElement = root;
      document.dispatchEvent(new Event('fullscreenchange'));
    });

    fireEvent.click(fullscreenButton);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('keeps the preview usable when fullscreen is rejected', () => {
    // 浏览器拒绝全屏只允许吞掉异常，不能炸组件 / A rejection must be swallowed,
    // never crash the component
    HTMLDivElement.prototype.requestFullscreen = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('denied'));
    document.exitFullscreen = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fullscreenElement,
    });

    const { container } = render(<HTMLRenderer content='<h1>x</h1>' />);
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();

    const fullscreenButton = container.querySelector('button[aria-label]') as HTMLButtonElement;
    expect(() => fireEvent.click(fullscreenButton)).not.toThrow();
    expect(iframe?.style.width).toBe('100%');
  });
});
