/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';
import type { PresetAssistantInfo } from '@/renderer/hooks/agent/usePresetAssistantInfo';
import { resolveConversationLeadingMark } from '@/renderer/pages/conversation/utils/conversationAssistantIdentity';

const conversation = (patch: Partial<TChatConversation> = {}): TChatConversation =>
  ({
    id: 'conv-1',
    name: '什么是工程改造',
    type: 'acp',
    created_at: 1,
    modified_at: 1,
    extra: { backend: 'claude' },
    ...patch,
  }) as TChatConversation;

const assistantInfo = (patch: Partial<PresetAssistantInfo> = {}): PresetAssistantInfo => ({
  name: 'Badou Cli',
  logo: '',
  isEmoji: false,
  ...patch,
});

describe('resolveConversationLeadingMark', () => {
  it('uses the assistant brand for the builtin aionrs agent with an image logo', () => {
    const mark = resolveConversationLeadingMark(
      conversation({ extra: { backend: 'aionrs' } }),
      assistantInfo({ backend: 'aionrs', logo: '/api/assets/logos/brand/badoucli.svg' }),
      {}
    );

    expect(mark).toEqual({ kind: 'brand', label: 'Badou Cli' });
  });

  it('keeps the catalog logo for a third-party agent conversation', () => {
    const mark = resolveConversationLeadingMark(
      conversation(),
      assistantInfo({ name: 'Claude Code', backend: 'claude', logo: '/api/assets/logos/ai-major/claude.svg' }),
      {}
    );

    expect(mark).toEqual({
      kind: 'image',
      value: '/api/assets/logos/ai-major/claude.svg',
      label: 'Claude Code',
    });
  });

  it('keeps an emoji avatar as an emoji mark', () => {
    const mark = resolveConversationLeadingMark(conversation(), assistantInfo({ logo: '🌸', isEmoji: true }), {});

    expect(mark).toEqual({ kind: 'emoji', value: '🌸', label: 'Badou Cli' });
  });

  it('keeps the assistant fallback for a preset assistant without an avatar', () => {
    const mark = resolveConversationLeadingMark(conversation(), assistantInfo({ isFallback: true }), {});

    expect(mark).toEqual({ kind: 'assistant_fallback', label: 'Badou Cli' });
  });

  it('uses the assistant brand for a builtin conversation assistant with an image avatar', () => {
    const mark = resolveConversationLeadingMark(
      conversation({
        extra: { backend: 'aionrs' },
        assistant: {
          id: 'bare:632f31d2',
          name: 'Badou Cli',
          backend: 'aionrs',
          avatar: '/api/assets/logos/brand/badoucli.svg',
        },
      }),
      undefined,
      {}
    );

    expect(mark).toEqual({ kind: 'brand', label: 'Badou Cli' });
  });

  it('keeps the image avatar for a third-party conversation assistant', () => {
    const mark = resolveConversationLeadingMark(
      conversation({
        assistant: {
          id: 'bare:2d23ff1c',
          name: 'Claude Code',
          backend: 'claude',
          avatar: '/api/assets/logos/ai-major/claude.svg',
        },
      }),
      undefined,
      {}
    );

    expect(mark).toEqual({
      kind: 'image',
      value: '/api/assets/logos/ai-major/claude.svg',
      label: 'Claude Code',
    });
  });

  it('uses the assistant brand for the builtin backend logo without an assistant identity', () => {
    const mark = resolveConversationLeadingMark(conversation({ extra: { backend: 'aionrs' } }), undefined, {
      aionrs: '/api/assets/logos/brand/badoucli.svg',
    });

    expect(mark).toEqual({ kind: 'brand', label: 'aionrs' });
  });

  it('keeps the image logo for a third-party backend without an assistant identity', () => {
    const mark = resolveConversationLeadingMark(conversation(), undefined, {
      claude: '/api/assets/logos/ai-major/claude.svg',
    });

    expect(mark).toEqual({
      kind: 'image',
      value: '/api/assets/logos/ai-major/claude.svg',
      label: 'claude',
    });
  });

  it('falls back to the generic mark when no logo is available', () => {
    const mark = resolveConversationLeadingMark(conversation(), undefined, {});

    expect(mark).toEqual({ kind: 'fallback', label: 'claude' });
  });
});
