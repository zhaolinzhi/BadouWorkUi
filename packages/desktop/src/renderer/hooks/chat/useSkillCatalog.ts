/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { collectInjectableSkillNames } from '@/common/chat/slash/invocableSkills';
import { useMemo } from 'react';
import useSWR from 'swr';

/**
 * The global skills index plus the skills a conversation can pull in on demand.
 *
 * The index is shared through the `skills-index` SWR key, so every consumer
 * (send box, skill indicator, attach button) reads one cached list.
 *
 * `injectableSkillNames` are the skills the conversation does not carry: its
 * skill snapshot is frozen at creation time, so a skill imported afterwards is
 * only reachable by sending it along with the turn.
 */
export const useSkillCatalog = (mountedSkills: readonly string[] | undefined) => {
  const { data: skillIndex, mutate } = useSWR('skills-index', () => ipcBridge.fs.listAvailableSkills.invoke());

  const injectableSkillNames = useMemo(
    () => collectInjectableSkillNames(mountedSkills, skillIndex),
    [mountedSkills, skillIndex]
  );

  return { skillIndex, injectableSkillNames, mutateSkillsIndex: mutate };
};
