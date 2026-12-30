import { describe, expect, it } from 'vitest';
import { INSPECT_ELEMENT_PREFIX, PICK_ELEMENT_MESSAGE, generatePickerScript } from './htmlPickerScript';

describe('点选脚本生成器', () => {
  it('enabled 时同时生成 webview 与 iframe 两条回传通道', () => {
    const script = generatePickerScript({ enabled: true });
    expect(script).toContain(INSPECT_ELEMENT_PREFIX);
    expect(script).toContain(PICK_ELEMENT_MESSAGE);
    expect(script).toContain('postMessage');
    expect(script).toContain('console.log');
  });

  it('payload 含全部字段名', () => {
    const script = generatePickerScript({ enabled: true });
    for (const field of [
      'selector',
      'tag',
      'html',
      'text',
      'style',
      'path',
      'ancestors',
      'openTag',
      'rect',
      'innerWidth',
      'innerHeight',
    ]) {
      expect(script, `payload 应含 ${field}`).toContain(field);
    }
  });

  it('enabled 时注入 hover 高亮的 overlay 与监听器', () => {
    const script = generatePickerScript({ enabled: true });
    expect(script).toContain('inspect-mode-overlay');
    expect(script).toContain('mousemove');
    expect(script).toContain('crosshair');
  });

  it('enabled 为 false 时只保留清理段，不注入点击与高亮逻辑', () => {
    const script = generatePickerScript({ enabled: false });
    expect(script).not.toContain(PICK_ELEMENT_MESSAGE);
    expect(script).not.toContain('console.log');
    expect(script).not.toContain('addEventListener');
    expect(script).not.toContain('crosshair');
    // 清理段要保留：负责摘掉上一次注入的浮层与监听器（行为验证见 htmlPickerScript.dom.test.ts）
    expect(script).toContain('inspect-mode-overlay');
  });

  it('copySuccess 文案可注入', () => {
    const script = generatePickerScript({ enabled: true, copySuccess: '已复制' });
    expect(script).toContain('已复制');
  });

  it('生成的是合法 JS（能被解析）', () => {
    const script = generatePickerScript({ enabled: true });
    expect(() => new Function(script)).not.toThrow();
  });
});
