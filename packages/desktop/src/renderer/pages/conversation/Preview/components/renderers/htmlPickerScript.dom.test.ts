/**
 * 点选脚本的真实执行行为测试 / Behavioral tests executing the picker script.
 *
 * `htmlPickerScript.test.ts` 只做字符串 contains 断言（生成器快照），评审变异实验
 * 证明 20/22 个实现变异能让那些测试全绿（通道退化、前缀与 payload 顺序颠倒、
 * 清理段失效、buildTag 丢字段、preventDefault 被删、捕获改冒泡……）。
 * 本文件在 jsdom 里真实执行 `generatePickerScript` 的产物、派发真实事件、
 * 断言双通道的行为语义，每个用例注明它击杀的变异。
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { INSPECT_ELEMENT_PREFIX, PICK_ELEMENT_MESSAGE, generatePickerScript } from './htmlPickerScript';

/** 从 console 消息里解出 payload / Parse payload out of a prefixed console message */
const parseConsolePayload = (message: string): Record<string, unknown> =>
  JSON.parse(message.slice(INSPECT_ELEMENT_PREFIX.length)) as Record<string, unknown>;

/** 等待 iframe 通道的 postMessage 到达（jsdom 的 postMessage 是异步派发的） */
const waitForMessage = async (): Promise<MessageEvent> => {
  return await new Promise<MessageEvent>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('postMessage 通道 2s 内没有收到消息')), 2000);
    window.addEventListener(
      'message',
      (event: MessageEvent) => {
        clearTimeout(timer);
        resolve(event);
      },
      { once: true }
    );
  });
};

/** 注入并执行脚本（模拟宿主把脚本塞进 iframe/webview） */
const runScript = (options: { enabled: boolean; copySuccess?: string }): void => {
  new Function(generatePickerScript(options))();
};

/** 派发一次可取消的冒泡 click（触发 document 捕获阶段监听器） */
const clickOn = (element: Element): MouseEvent => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
};

describe('点选脚本行为（jsdom 真实执行）', () => {
  let consoleLog: MockInstance;

  beforeEach(() => {
    consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleLog.mockRestore();
    document.body.innerHTML = '';
  });

  /** 取出以 PREFIX 开头的 console 消息（没有则让用例失败） */
  const prefixedConsoleMessage = (): string => {
    const messages = consoleLog.mock.calls.map((call) => String(call[0]));
    const prefixed = messages.filter((message) => message.startsWith(INSPECT_ELEMENT_PREFIX));
    expect(prefixed, 'console 通道应收到带前缀的消息').not.toHaveLength(0);
    return prefixed[0];
  };

  it('双通道语义：console 前缀在前 + payload 完整，postMessage 与 console 的 payload 一致', async () => {
    // 杀变异：通道退化成旧格式（只发 html/tag，丢 selector 等 12 个字段）；
    // 杀变异：前缀与 payload 顺序颠倒（宿主 startsWith(PREFIX) 永远判空）。
    document.body.innerHTML = '<div id="root"><button class="btn primary">点我</button></div>';
    runScript({ enabled: true });

    // jsdom 没有 innerText 布局实现（`el.innerText` 恒为 undefined），文本字段的值断言
    // 在 node 环境的生成器快照里做；这里断言的是「字段存在且语义齐全」的通道语义。
    const eventPromise = waitForMessage();
    const clickEvent = clickOn(document.querySelector('button') as Element);
    const messageEvent = await eventPromise;

    // webview 通道：前缀必须在最前面（顺序语义），后面紧跟可解析的完整 payload
    const consoleMessage = prefixedConsoleMessage();
    const payload = parseConsolePayload(consoleMessage);
    expect(payload.selector).toBe('#root > button.btn.primary');
    expect(payload.tagName).toBe('button');
    expect(payload.openTag).toBe('<button class="btn primary">');
    expect(payload.html).toBe('<button class="btn primary">点我</button>');
    expect(typeof payload.text).toBe('string');
    expect(typeof payload.textSnippet).toBe('string');
    expect(payload.rect).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(payload.innerWidth).toBe(window.innerWidth);

    // iframe 通道：type 正确，payload 与 console 通道完全一致（同一对象语义）
    expect(messageEvent.type).toBe('message');
    const data = messageEvent.data as { type?: string; payload?: Record<string, unknown> };
    expect(data.type).toBe(PICK_ELEMENT_MESSAGE);
    expect(data.payload).toEqual(payload);

    // preventDefault 语义顺带在同一事件上验证：点选必须拦下默认行为（页面不能跳转）
    expect(clickEvent.defaultPrevented).toBe(true);
  });

  it('preventDefault 语义：点选拦截可取消 click 的默认行为', () => {
    // 单独成用例，防止上面的合并断言因通道问题提前失败而漏掉该语义。
    document.body.innerHTML = '<a href="https://example.com" id="link">跳转</a>';
    runScript({ enabled: true });

    const event = clickOn(document.getElementById('link') as Element);
    expect(event.defaultPrevented).toBe(true);
  });

  it('捕获阶段：目标元素冒泡监听器 stopPropagation 也拦不住点选', () => {
    // 杀变异：click 监听从捕获改冒泡——页面自己的 stopPropagation 会让点选静默失效。
    document.body.innerHTML = '<div id="wrap"><button id="btn">点我</button></div>';
    runScript({ enabled: true });

    const button = document.getElementById('btn') as Element;
    button.addEventListener('click', (event) => event.stopPropagation());

    clickOn(button);
    // document 上的捕获监听器先于目标冒泡监听器触发，所以仍能收到消息
    prefixedConsoleMessage();
  });

  it('重复注入不双发：同 document 连注两次脚本后点击只回传一次', () => {
    // 杀变异：清理段删掉 removeEventListener("click", ..., true)——重复注入后点击双发。
    document.body.innerHTML = '<button id="btn">点我</button>';
    runScript({ enabled: true });
    runScript({ enabled: true });

    clickOn(document.getElementById('btn') as Element);
    const prefixed = consoleLog.mock.calls
      .map((call) => String(call[0]))
      .filter((message) => message.startsWith(INSPECT_ELEMENT_PREFIX));
    expect(prefixed).toHaveLength(1);
  });

  it('buildTag 语义：tag 是 tag#id.class 的简化选择器', () => {
    // 杀变异：buildTag 只返回 tagName（丢 id/class），badouwork 的 addDomSnippet 依赖该格式。
    document.body.innerHTML = '<a id="link" class="cta primary" href="https://example.com">链接</a>';
    runScript({ enabled: true });

    clickOn(document.getElementById('link') as Element);
    const payload = parseConsolePayload(prefixedConsoleMessage());
    expect(payload.tag).toBe('a#link.cta');
    expect(payload.id).toBe('link');
    expect(payload.className).toBe('cta primary');
  });

  it('enabled:false 清理语义：摘掉浮层与监听器，恢复光标且点击无输出', () => {
    // enabled 脚本先把页面置为点选态，再用 disabled 脚本关闭——验证清理段的真实效果。
    document.body.innerHTML = '<button id="btn">点我</button>';
    runScript({ enabled: true });
    expect(document.getElementById('inspect-mode-overlay')).not.toBeNull();
    expect(document.body.style.cursor).toBe('crosshair');

    runScript({ enabled: false });

    expect(document.getElementById('inspect-mode-overlay')).toBeNull();
    expect(document.getElementById('inspect-mode-style')).toBeNull();
    expect(document.body.style.cursor).toBe('');
    expect((window as typeof window & { __inspectModeListeners?: unknown }).__inspectModeListeners).toBeNull();

    consoleLog.mockClear();
    clickOn(document.getElementById('btn') as Element);
    expect(consoleLog.mock.calls).toHaveLength(0);
  });
});
