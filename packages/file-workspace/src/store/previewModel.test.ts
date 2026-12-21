import { describe, expect, it } from 'vitest';
import { applySaveResult, isDirty, needsCloseConfirm, tabFromRead } from './previewModel';

describe('预览 tab 模型', () => {
  it('读取成功后是 ready 且不 dirty', () => {
    const tab = tabFromRead('t1', 'a.md', '# hi', 'markdown', { title: 'a.md' });
    expect(tab.status).toBe('ready');
    expect(isDirty(tab)).toBe(false);
    expect(tab.title).toBe('a.md');
  });

  it('missingFile 标记转成 missing 态', () => {
    const tab = tabFromRead('t1', 'a.md', '', 'markdown', { missingFile: true });
    expect(tab.status).toBe('missing');
  });

  it('oversized 标记转成 oversized 态', () => {
    const tab = tabFromRead('t1', 'a.bin', '', 'code', { oversized: true });
    expect(tab.status).toBe('oversized');
  });

  it('unsupported 类型转成 unsupported 态', () => {
    const tab = tabFromRead('t1', 'a.doc', '', 'unsupported', {});
    expect(tab.status).toBe('unsupported');
  });

  it('编辑后变 dirty', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', {}), content: '# hi!' };
    expect(isDirty(tab)).toBe(true);
    expect(needsCloseConfirm(tab)).toBe(true);
  });

  it('保存成功后 dirty 消失', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', {}), content: '# hi!' };
    const saved = applySaveResult(tab, { kind: 'ok' });
    expect(isDirty(saved)).toBe(false);
  });

  it('保存成功后用宿主回传的新 lastModified', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', { lastModified: 1 }), content: '# hi!' };
    const saved = applySaveResult(tab, { kind: 'ok', lastModified: 2 });
    expect(saved.metadata.lastModified).toBe(2);
  });

  it('保存成功但宿主没回传 lastModified 时保留原值', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', { lastModified: 1 }), content: '# hi!' };
    const saved = applySaveResult(tab, { kind: 'ok' });
    expect(saved.metadata.lastModified).toBe(1);
  });

  it('保存冲突时保持 dirty', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', {}), content: '# hi!' };
    const after = applySaveResult(tab, { kind: 'conflict' });
    expect(isDirty(after)).toBe(true);
    expect(after.errorDetail).toBe('conflict');
  });

  it('保存失败时保持 dirty 并带出原因', () => {
    const tab = { ...tabFromRead('t1', 'a.md', '# hi', 'markdown', {}), content: '# hi!' };
    const after = applySaveResult(tab, { kind: 'failed', detail: 'EACCES' });
    expect(isDirty(after)).toBe(true);
    expect(after.errorDetail).toBe('EACCES');
  });
});
