/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';

import { decodeTokenClaims, decodeTokenExpiry } from '@/renderer/services/account/tokenExpiry';

/** Encode a value as base64url, the way a JWT does. */
function encodeSegment(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Build a JWT with the given payload. The signature is never checked. */
function makeToken(payload: Record<string, unknown>): string {
  return `${encodeSegment({ alg: 'HS256', typ: 'JWT' })}.${encodeSegment(payload)}.signature`;
}

describe('decodeTokenExpiry', () => {
  it('turns the JWT exp claim into a millisecond timestamp', () => {
    const token = makeToken({ exp: 1796026838, user_name: 'someone@example.com' });
    expect(decodeTokenExpiry(token)).toBe(1796026838 * 1000);
  });

  it('decodes a payload that contains non-ASCII characters', () => {
    // The real AIPaaS token carries Chinese names inside LOGON_BDUSER, so the
    // payload is not plain ASCII.
    const token = makeToken({ exp: 1796026838, LOGON_BDUSER: { roleName: '内测用户' } });
    expect(decodeTokenExpiry(token)).toBe(1796026838 * 1000);
    expect(decodeTokenClaims(token)?.exp).toBe(1796026838);
  });

  it('returns null when the payload carries no exp claim', () => {
    expect(decodeTokenExpiry(makeToken({ user_name: 'someone@example.com' }))).toBeNull();
  });

  it('returns null when the exp claim is not a number', () => {
    expect(decodeTokenExpiry(makeToken({ exp: 'soon' }))).toBeNull();
  });

  it('returns null for a token that is not a JWT', () => {
    expect(decodeTokenExpiry('not-a-jwt')).toBeNull();
  });

  it('returns null when the payload is not valid JSON', () => {
    expect(decodeTokenExpiry('aGVsbG8.bm90LWpzb24.c2ln')).toBeNull();
  });
});
