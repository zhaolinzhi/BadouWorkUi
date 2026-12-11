/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * 模型列表的派生逻辑 —— AI 会话与「问知识库」共用这一份。
 */
import { describe, expect, it } from 'vitest';

import {
  buildAiModelGroups,
  buildAiModelOptionId,
  findAiModelOptionByModelName,
  flattenAiModelGroups,
  type AiModelProvider,
} from '../modelOptions';

/** 假的「可用模型」判定 —— 只看 models 列表。 */
const availableOf = (provider: AiModelProvider): string[] => provider.models ?? [];

describe('buildAiModelGroups', () => {
  it('groups models by provider', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-1', name: '厂商一', models: ['model-a', 'model-b'] },
        { id: 'p-2', name: '厂商二', models: ['model-c'] },
      ],
      availableOf
    );

    expect(groups).toHaveLength(2);
    expect(groups[0].key).toBe('p-1');
    expect(groups[0].title).toBe('厂商一');
    expect(groups[0].models.map((m) => m.modelName)).toEqual(['model-a', 'model-b']);
    expect(groups[1].title).toBe('厂商二');
  });

  it('drops providers that are disabled', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-1', name: '停用的', enabled: false, models: ['model-a'] },
        { id: 'p-2', name: '启用的', enabled: true, models: ['model-b'] },
      ],
      availableOf
    );

    expect(groups.map((g) => g.key)).toEqual(['p-2']);
  });

  it('keeps providers that do not say whether they are enabled', () => {
    const groups = buildAiModelGroups([{ id: 'p-1', name: '厂商一', models: ['model-a'] }], availableOf);
    expect(groups).toHaveLength(1);
  });

  it('drops the Google Auth platform — AionCore cannot run those models', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-google', name: 'Gemini Google Auth', platform: 'gemini-with-google-auth', models: ['gemini-3-pro'] },
        { id: 'p-1', name: '厂商一', platform: 'openai', models: ['gpt-5'] },
      ],
      availableOf
    );

    expect(groups.map((g) => g.key)).toEqual(['p-1']);
  });

  it('drops providers without any available model', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-empty', name: '空的', models: [] },
        { id: 'p-1', name: '厂商一', models: ['model-a'] },
      ],
      availableOf
    );

    expect(groups.map((g) => g.key)).toEqual(['p-1']);
  });

  it('falls back to the provider id when the name is missing', () => {
    const groups = buildAiModelGroups([{ id: 'p-1', models: ['model-a'] }], availableOf);
    expect(groups[0].title).toBe('p-1');
  });

  it('gives every model a globally unique id built from provider and model', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-1', name: '厂商一', models: ['model-a'] },
        { id: 'p-2', name: '厂商二', models: ['model-a'] },
      ],
      availableOf
    );

    const ids = groups.flatMap((g) => g.models.map((m) => m.id));
    expect(ids).toEqual(['p-1::model-a', 'p-2::model-a']);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('buildAiModelOptionId', () => {
  it('joins provider id and model name with a double colon', () => {
    expect(buildAiModelOptionId('p-1', 'model-a')).toBe('p-1::model-a');
  });
});

describe('flattenAiModelGroups', () => {
  it('flattens the groups into one list, keeping the order', () => {
    const groups = buildAiModelGroups(
      [
        { id: 'p-1', name: '厂商一', models: ['model-a'] },
        { id: 'p-2', name: '厂商二', models: ['model-b'] },
      ],
      availableOf
    );

    expect(flattenAiModelGroups(groups).map((m) => m.modelName)).toEqual(['model-a', 'model-b']);
  });
});

describe('findAiModelOptionByModelName', () => {
  const options = flattenAiModelGroups(
    buildAiModelGroups(
      [
        { id: 'p-1', name: '厂商一', models: ['model-a'] },
        { id: 'p-2', name: '厂商二', models: ['model-b'] },
      ],
      availableOf
    )
  );

  it('finds the model by its name', () => {
    expect(findAiModelOptionByModelName(options, 'model-b')?.providerId).toBe('p-2');
  });

  it('returns undefined for an unknown or missing name', () => {
    expect(findAiModelOptionByModelName(options, 'model-z')).toBeUndefined();
    expect(findAiModelOptionByModelName(options, undefined)).toBeUndefined();
  });
});
