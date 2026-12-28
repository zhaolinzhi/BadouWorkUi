import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_DOCUMENT_EXTENSIONS } from '@common/utils/fileAssociations/documentExtensions';

/**
 * 打包期的注册清单在 YAML 里，运行时的白名单在 TS 里 —— 形式不同，无法共享代码。
 * 这个测试就是两者之间的锁：改一边不改另一边，测试就红。
 *
 * 文件放在 `tests/unit/common/fileAssociations/` 而不是 `tests/unit/build-scripts/`：
 * 后者已有 15 个直接子项（超过 ≤10 的上限），再加会让它更糟。
 */
const BUILDER_CONFIG_PATH = path.resolve(__dirname, '../../../../packages/desktop/electron-builder.yml');

const readBuilderConfig = (): string => fs.readFileSync(BUILDER_CONFIG_PATH, 'utf8');

/** 取出 YAML 里 `fileAssociations:` 段落的每一条 `- ext: xxx`。 */
const readRegisteredExtensions = (): string[] => {
  const lines = readBuilderConfig().split('\n');
  const result: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    if (/^fileAssociations:\s*$/.test(line)) {
      inBlock = true;
      continue;
    }
    if (!inBlock) continue;
    if (/^\S/.test(line)) break; // 下一个顶层键 → 段落结束
    const match = /^\s*-\s*ext:\s*([A-Za-z0-9]+)\s*$/.exec(line);
    if (match) result.push(match[1].toLowerCase());
  }
  return result;
};

describe('electron-builder fileAssociations', () => {
  it('registers every extension of the runtime allowlist', () => {
    expect(readRegisteredExtensions().toSorted()).toEqual([...SUPPORTED_DOCUMENT_EXTENSIONS].toSorted());
  });

  it('registers the extensions the product asked for', () => {
    const registered = readRegisteredExtensions();
    for (const ext of ['md', 'doc', 'docx', 'txt', 'xlsx', 'xls', 'csv', 'pdf', 'ppt', 'pptx']) {
      expect(registered).toContain(ext);
    }
  });

  it('gives every entry a name and a role', () => {
    const lines = readBuilderConfig().split('\n');
    let inBlock = false;
    let entries = 0;
    for (const line of lines) {
      if (/^fileAssociations:\s*$/.test(line)) {
        inBlock = true;
        continue;
      }
      if (!inBlock) continue;
      if (/^\S/.test(line)) break;
      if (/^\s*-\s*ext:/.test(line)) entries += 1;
    }
    const block = lines.filter((line) => /^\s*-\s*ext:|^\s+name:|^\s+role:/.test(line)).join('\n');
    const nameCount = (block.match(/name:/g) ?? []).length;
    const roleCount = (block.match(/role:/g) ?? []).length;
    expect(nameCount).toBe(entries);
    expect(roleCount).toBe(entries);
  });
});
