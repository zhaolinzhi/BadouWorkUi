/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 知识库问答的 SSE 工具：base64 解码与 SSE 帧解析。
 */

/**
 * Base64 → 字符串，正确处理 UTF-8（含中文）。
 *
 * 后端把整个 JSON 包了一层 base64。直接 `atob` 会把多字节字符拆坏
 * （一个汉字在 UTF-8 里是 3 个字节，atob 按 1 字节解就会乱码），
 * 所以先解成字节序列，再用 TextDecoder 还原。
 */
export function base64DecodeUnicode(input: string): string {
  const binary = atob(input);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/** 一帧 SSE 事件。 */
export type SseEvent = {
  /** SSE 的 `event:` 字段；没写就是 `message`。 */
  event: string;
  /** SSE 的 `data:` 字段（多行 data 已用 \n 拼好）。 */
  data: string;
};

/**
 * 把 ReadableStream<Uint8Array> 解析成一个个 SSE 事件。
 *
 * SSE 协议要点：
 * - 事件之间用空行（\n\n，兼容 \r\n\r\n）分隔
 * - 一个事件内部每行是 `field: value`
 * - `data:` 可以出现多次，最终用 \n 拼起来
 * - 帧可能在任意字节边界被切断 —— 必须跨 chunk 缓存半行
 *
 * @param stream `response.body`（fetch 的 SSE 响应体）
 */
export async function* parseSseStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  /** 跨 chunk 的未完成内容（可能含半帧、半行）。 */
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE 事件之间用空行分隔。兼容 \r\n。
      const segments = buffer.split(/\r?\n\r?\n/);
      // 最后一段可能是还没收完的半个事件 —— 留给下一轮。
      buffer = segments.pop() ?? '';

      for (const segment of segments) {
        const event = parseSseSegment(segment);
        if (event) yield event;
      }
    }
    // 流结束后，buffer 里若还有没带空行尾巴的最后一帧，也解析出来。
    if (buffer.trim()) {
      const event = parseSseSegment(buffer);
      if (event) yield event;
    }
  } finally {
    reader.releaseLock();
  }
}

/** 解析单个 SSE 事件块（不含分隔它的空行）。 */
function parseSseSegment(segment: string): SseEvent | null {
  if (!segment.trim()) return null;

  let event = 'message';
  const dataLines: string[] = [];

  for (const rawLine of segment.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith(':')) continue; // SSE 注释 / 心跳
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon);
    // 值开头若紧跟一个空格，按协议要去掉这一个空格。
    let value = line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }

  // 只有注释（心跳）、没有任何 data: 行的块不是事件，不派发。
  if (dataLines.length === 0) return null;

  return { event, data: dataLines.join('\n') };
}
