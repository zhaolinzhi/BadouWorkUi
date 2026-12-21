import { describe, expect, it } from 'vitest';
import type { FileTreeSource } from './ports';

describe('端口契约', () => {
  it('只实现 listChildren 与 reveal 也能通过类型检查', () => {
    const source: FileTreeSource<string> = {
      listChildren: async () => [],
      reveal: async () => [],
    };
    expect(source.watch).toBeUndefined();
    expect(source.search).toBeUndefined();
  });
});
