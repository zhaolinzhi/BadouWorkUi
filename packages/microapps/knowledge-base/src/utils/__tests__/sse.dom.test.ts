/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * SSE 工具：base64 unicode 解码 + 帧解析（含跨 chunk 切断）。
 */
import { describe, expect, it } from 'vitest';
import { base64DecodeUnicode, parseSseStream, type SseEvent } from '../sse';

describe('base64DecodeUnicode', () => {
  it('解码 ASCII', () => {
    expect(base64DecodeUnicode(btoa('hello'))).toBe('hello');
  });

  it('正确解码 UTF-8 中文（不出现乱码）', () => {
    const text = '这份报告主要包含三部分';
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    expect(base64DecodeUnicode(encoded)).toBe(text);
  });
});

/** 把字符串包装成 SSE 流，模拟 fetch response.body。 */
const streamFrom = (chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(encoder.encode(chunks[i]));
        i += 1;
      } else {
        controller.close();
      }
    },
  });
};

const collect = async (chunks: string[]): Promise<SseEvent[]> => {
  const events: SseEvent[] = [];
  for await (const evt of parseSseStream(streamFrom(chunks))) events.push(evt);
  return events;
};

describe('parseSseStream', () => {
  it('解析默认 event=message 的正文事件', async () => {
    const events = await collect(['data: {"done":false}\n\n']);
    expect(events).toEqual([{ event: 'message', data: '{"done":false}' }]);
  });

  it('解析带 event: thinking 的事件', async () => {
    const events = await collect(['event: thinking\ndata: eyJkb25lIjpmYWxzZX0=\n\n']);
    expect(events[0].event).toBe('thinking');
  });

  it('一次返回多个事件', async () => {
    const events = await collect(['event: thinking\ndata: A\n\n' + 'data: B\n\n']);
    expect(events).toHaveLength(2);
    expect(events[0].event).toBe('thinking');
    expect(events[1].event).toBe('message');
  });

  it('帧在任意字节边界被切断也能正确拼回', async () => {
    const frame = 'event: thinking\ndata: eyJkb25lIjpmYWxzZX0=\n\n';
    // 从中间一刀切开，分两个 chunk
    const mid = Math.floor(frame.length / 2);
    const events = await collect([frame.slice(0, mid), frame.slice(mid)]);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('thinking');
    expect(events[0].data).toBe('eyJkb25lIjpmYWxzZX0=');
  });

  it('兼容 \\r\\n 行尾', async () => {
    const events = await collect(['data: A\r\n\r\n']);
    expect(events).toEqual([{ event: 'message', data: 'A' }]);
  });

  it('多个 data: 行用 \\n 拼接', async () => {
    const events = await collect(['data: line1\ndata: line2\n\n']);
    expect(events[0].data).toBe('line1\nline2');
  });

  it('忽略注释行（心跳）', async () => {
    const events = await collect([': keep-alive\n\ndata: A\n\n']);
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe('A');
  });
});
