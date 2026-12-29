import { describe, expect, it } from 'vitest';
import { readConversationSendBoxFiles, writeConversationSendBoxFiles } from '@renderer/hooks/chat/useSendBoxDraft';
import { localSelectionItems } from '@/renderer/utils/file/fileSelection';

describe('writeConversationSendBoxFiles', () => {
  it('stores the file so a not-yet-mounted send box picks it up', () => {
    writeConversationSendBoxFiles('conv-1', 'aionrs', localSelectionItems(['/w/docs/a.md']));
    const files = readConversationSendBoxFiles('conv-1', 'aionrs');
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe('/w/docs/a.md');
    expect(files[0].chatRef).toEqual({ kind: 'local', path: '/w/docs/a.md' });
  });

  it('keeps the buckets of different conversations apart', () => {
    writeConversationSendBoxFiles('conv-2', 'aionrs', localSelectionItems(['/w/docs/a.md']));
    writeConversationSendBoxFiles('conv-3', 'aionrs', localSelectionItems(['/w/docs/b.md']));
    expect(readConversationSendBoxFiles('conv-2', 'aionrs')[0].path).toBe('/w/docs/a.md');
    expect(readConversationSendBoxFiles('conv-3', 'aionrs')[0].path).toBe('/w/docs/b.md');
  });

  it('keeps the buckets of different agent types apart', () => {
    writeConversationSendBoxFiles('conv-4', 'aionrs', localSelectionItems(['/w/a.md']));
    writeConversationSendBoxFiles('conv-4', 'acp', localSelectionItems(['/w/b.md']));
    expect(readConversationSendBoxFiles('conv-4', 'aionrs')[0].path).toBe('/w/a.md');
    expect(readConversationSendBoxFiles('conv-4', 'acp')[0].path).toBe('/w/b.md');
  });

  it('appends without dropping what was already there', () => {
    writeConversationSendBoxFiles('conv-5', 'aionrs', localSelectionItems(['/w/a.md']));
    writeConversationSendBoxFiles('conv-5', 'aionrs', localSelectionItems(['/w/b.md']));
    expect(readConversationSendBoxFiles('conv-5', 'aionrs').map((item) => item.path)).toEqual(['/w/a.md', '/w/b.md']);
  });
});
