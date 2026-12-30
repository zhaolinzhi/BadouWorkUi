import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_DOCUMENT_EXTENSIONS,
  getDocumentExtension,
  isSupportedDocumentExtension,
  isSupportedDocumentPath,
} from '@common/utils/fileAssociations/documentExtensions';

describe('documentExtensions', () => {
  it('covers the extensions the product asked for', () => {
    for (const ext of ['md', 'doc', 'docx', 'txt', 'xlsx', 'xls', 'csv', 'pdf', 'ppt', 'pptx']) {
      expect(SUPPORTED_DOCUMENT_EXTENSIONS).toContain(ext);
    }
  });

  it('extracts a lowercase extension', () => {
    expect(getDocumentExtension('/a/b/Report.DOCX')).toBe('docx');
    expect(getDocumentExtension('/a/b/report.md')).toBe('md');
  });

  it('returns an empty extension for names without one', () => {
    expect(getDocumentExtension('/a/b/README')).toBe('');
    expect(getDocumentExtension('/a/b/report.')).toBe('');
    expect(getDocumentExtension('/a.b/report')).toBe('');
    expect(getDocumentExtension('')).toBe('');
  });

  it('ignores a dot that belongs to a directory name', () => {
    expect(getDocumentExtension('/a.b/report')).toBe('');
    expect(getDocumentExtension('C:\\dir.v2\\report.md')).toBe('md');
  });

  it('recognises supported extensions case-insensitively', () => {
    expect(isSupportedDocumentExtension('MD')).toBe(true);
    expect(isSupportedDocumentExtension('Md')).toBe(true);
    expect(isSupportedDocumentExtension('exe')).toBe(false);
  });

  it('recognises supported paths', () => {
    expect(isSupportedDocumentPath('/a/b/note.md')).toBe(true);
    expect(isSupportedDocumentPath('/a/b/archive.zip')).toBe(false);
    expect(isSupportedDocumentPath('/a/b/noext')).toBe(false);
  });
});
