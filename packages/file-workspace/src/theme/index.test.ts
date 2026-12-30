import { describe, expect, it } from 'vitest';
import { themeToStyle } from './index';

describe('主题合并', () => {
  it('忽略非 CSS 变量的键', () => {
    expect(themeToStyle({ '--fw-bg-1': '#000', color: 'red' })).toEqual({ '--fw-bg-1': '#000' });
  });

  it('未传主题时返回空对象', () => {
    expect(themeToStyle()).toEqual({});
  });
});
