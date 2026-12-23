import { describe, expect, it } from 'vitest';

import { buildNotesToolError, buildNotesToolResult, countChars } from '@/process/resources/builtinMcp/notesTool';

describe('buildNotesToolResult', () => {
  it('carries the payload as JSON text', () => {
    const result = buildNotesToolResult({ id: 'nt_1', title: 'Tokyo' });

    expect(result.content).toHaveLength(1);
    expect(result.content[0].type).toBe('text');
    expect(JSON.parse(result.content[0].text)).toEqual({ id: 'nt_1', title: 'Tokyo' });
    expect(result.isError).toBeUndefined();
  });
});

describe('buildNotesToolError', () => {
  it('marks the result as an error and says what went wrong', () => {
    const result = buildNotesToolError('note not found');

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('Error: note not found');
  });
});

describe('countChars', () => {
  it('counts code points, not UTF-16 code units', () => {
    // An emoji is one character but two UTF-16 code units. The backend counts
    // code points, so the offsets the model feeds back must match.
    expect(countChars('量子纠缠')).toBe(4);
    expect(countChars('🚀')).toBe(1);
    expect('🚀'.length).toBe(2);
    expect(countChars('a🚀b')).toBe(3);
  });

  it('counts an empty string as zero', () => {
    expect(countChars('')).toBe(0);
  });
});
