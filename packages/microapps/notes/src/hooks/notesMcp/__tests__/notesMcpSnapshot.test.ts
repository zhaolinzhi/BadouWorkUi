/**
 * 笔记 MCP 的内联快照 —— 后端唯一可靠的 MCP 挂载通道。
 *
 * 形状必须与后端 `SessionMcpServer` 的 serde 对齐：`{id, name, transport}`。
 */
import { describe, expect, it } from 'vitest';

import { buildNotesServerSnapshot, NOTES_SERVER_MCP_URL } from '../notesMcpSnapshot';

describe('笔记 MCP 内联快照', () => {
  it('形状与后端 SessionMcpServer 对齐 —— 三段齐全', () => {
    const snapshot = buildNotesServerSnapshot();

    expect(typeof snapshot.id).toBe('string');
    expect(snapshot.id.length).toBeGreaterThan(0);
    expect(typeof snapshot.name).toBe('string');
    expect(snapshot.name.length).toBeGreaterThan(0);
    expect(snapshot.transport.type).toBe('sse');
    expect(typeof snapshot.transport.url).toBe('string');
    expect(snapshot.transport.url.length).toBeGreaterThan(0);
  });

  it('name 是 notes-server —— 后端按 name 注入 MCP 配置', () => {
    expect(buildNotesServerSnapshot().name).toBe('notes-server');
  });

  it('url 用的是导出的常量 —— MCP 就绪后只改那一行', () => {
    expect(buildNotesServerSnapshot().transport.url).toBe(NOTES_SERVER_MCP_URL);
  });

  it('每次返回同一个对象 —— payload 不因调用而抖动', () => {
    expect(buildNotesServerSnapshot()).toBe(buildNotesServerSnapshot());
  });
});
