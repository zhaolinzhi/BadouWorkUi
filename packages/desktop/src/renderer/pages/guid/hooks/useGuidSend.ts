/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { extractInvocableSkillNames } from '@/common/chat/slash/invocableSkills';
import { uuid } from '@/common/utils/utils';
import { type ChatFileRef, chatFileRefPath } from '@/common/types/chatFile';
import { resolveAskUserServerToAttach } from '@/common/chat/askUserTool';
import { resolveNotesServerToAttach } from '@/common/chat/notesMcp';
import { getCleanFileNames } from '@/renderer/services/FileService';
import type { IMcpServer, TProviderWithModel } from '@/common/config/storage';
import { toSessionMcpServer } from '@/renderer/hooks/mcp/catalog';
import { emitter } from '@/renderer/utils/emitter';
import { updateWorkspaceTime } from '@/renderer/utils/workspace/workspaceHistory';
import { Message } from '@arco-design/web-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { findAllKbTokens, extractKbMcpServerIdsFromInput } from '@/renderer/utils/kb/atKbInsertion';
import { buildKbTailHint } from '@/renderer/utils/kb/injectKbPrompt';
import { useKnowledgeBaseList } from '@/renderer/hooks/kb-chat/useKnowledgeBaseList';
import { type TFunction } from 'i18next';
import type { NavigateFunction } from 'react-router-dom';
import { mutate as swrMutate } from 'swr';
import { getConversationCreateErrorMessage } from '@/renderer/pages/conversation/utils/conversationCreateError';
import { buildConversationName } from '@aionui/ui';
import type { AcpModelInfo } from '../types';

export type GuidSendDeps = {
  // Input state
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  files: ChatFileRef[];
  setFiles: React.Dispatch<React.SetStateAction<ChatFileRef[]>>;
  dir: string;
  setDir: React.Dispatch<React.SetStateAction<string>>;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  loading: boolean;

  // Whether the conversation that is about to be created gets the
  // `subagent_*` tools (the guid page's subagent switch).
  subagentEnabled: boolean;

  // Assistant state
  selectedAssistantId: string | null;
  selectedAssistantBackend: string;
  selectedMode: string;
  selectedAcpModel: string | null;
  selectedThoughtLevelValue?: string;
  currentAcpCachedModelInfo: AcpModelInfo | null;
  current_model: TProviderWithModel | undefined;

  guidDisabledBuiltinSkills: string[] | undefined;
  guidEnabledSkills: string[] | undefined;
  /**
   * User-installed skills this conversation does not carry. A `/name` token in
   * the first message that names one of them is forwarded as `inject_skills`
   * so the backend injects its instructions into that turn.
   */
  injectableSkillNames?: readonly string[];
  assistantDefaultSkillIds?: string[];
  assistantDefaultDisabledBuiltinSkillIds?: string[];
  availableMcpServers: IMcpServer[];
  selectedMcpServerIds: string[] | undefined;
  assistantDefaultMcpIds?: string[];
  isGoogleAuth: boolean;

  // Mention state reset
  setMentionOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMentionQuery: React.Dispatch<React.SetStateAction<string | null>>;
  setMentionSelectorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMentionActiveIndex: React.Dispatch<React.SetStateAction<number>>;

  // Navigation
  navigate: NavigateFunction;
  t: TFunction;
  localeKey: string;

  /**
   * Resolve an @kb:<name> token (from the renderer-visible form in the Guid
   * textarea) back to its kbId. Provided by GuidPage and keyed by
   * `(name, isShared)` so personal+shared KBs with the same display name
   * don't alias to the same MCP server id.
   */
  resolveKbId?: (name: string, isShared: boolean) => string | undefined;
};

export type GuidSendResult = {
  handleSend: () => Promise<void>;
  sendMessageHandler: () => void;
  isButtonDisabled: boolean;
};

/**
 * Hook that manages the send logic for ACP and Aion CLI conversations.
 */
export const useGuidSend = (deps: GuidSendDeps): GuidSendResult => {
  const {
    input,
    setInput,
    files,
    setFiles,
    dir,
    setDir,
    setLoading,
    loading,
    subagentEnabled,
    selectedAssistantId,
    selectedAssistantBackend,
    selectedMode,
    selectedAcpModel,
    selectedThoughtLevelValue,
    currentAcpCachedModelInfo,
    current_model,
    guidDisabledBuiltinSkills,
    guidEnabledSkills,
    injectableSkillNames,
    assistantDefaultSkillIds,
    assistantDefaultDisabledBuiltinSkillIds,
    availableMcpServers,
    selectedMcpServerIds,
    assistantDefaultMcpIds,
    setMentionOpen,
    setMentionQuery,
    setMentionSelectorOpen,
    setMentionActiveIndex,
    navigate,
    t,
    localeKey,
    resolveKbId,
  } = deps;
  const sendingRef = useRef(false);
  // Mirror the live resolver in a ref so handleSend's dep array does not have
  // to depend on it (it's owned by GuidPage and would otherwise thrash on
  // every KB-list refresh).
  const resolveKbIdRef = useRef(resolveKbId);
  useEffect(() => {
    resolveKbIdRef.current = resolveKbId;
  }, [resolveKbId]);
  const { personalItems, sharedItems } = useKnowledgeBaseList();
  const knownKbIds = useMemo(
    () => new Set([...personalItems, ...sharedItems].map((k) => k.id)),
    [personalItems, sharedItems]
  );

  /**
   * Give a freshly created conversation the `subagent_*` tools.
   *
   * The guid page's switch is a "next conversation" choice: the capability is
   * per conversation and the conversation does not exist yet at that point.
   * Enabling it right after creation (and before the first message is sent)
   * means the first turn can already delegate work to subagents.
   */
  const enableSubagentForConversation = useCallback(
    async (conversationId: string) => {
      if (!subagentEnabled) return;
      try {
        await ipcBridge.subagent.enable.invoke({ id: conversationId });
      } catch (error) {
        // The capability is an opt-in extra: a failure must never block the
        // send. The conversation still works, just without the subagent tools.
        console.warn('Failed to enable subagent for the new conversation:', error);
      }
    },
    [subagentEnabled]
  );

  const handleSend = useCallback(async () => {
    if (!selectedAssistantId) {
      return;
    }
    if (!input.trim() && files.length === 0) {
      return;
    }
    // Backend rejects empty `content` even with files attached. When user
    // sends only attachments (no text), prepend file refs so the model
    // sees what is being attached.
    const baseText = input.trim() ? input : getCleanFileNames(files.map(chatFileRefPath)).join(' ');
    // A `/skill-name` token naming a skill this conversation does not carry
    // travels with the first message so the backend injects its instructions
    // into that turn. Only names of user-installed skills are matched, so an
    // agent command (`/compact`) or a path fragment never reads as a skill.
    const injectSkills = extractInvocableSkillNames(baseText, injectableSkillNames ?? []);

    const isCustomWorkspace = !!dir;
    const finalWorkspace = dir || '';

    const assistantConversationId = selectedAssistantId;
    const assistantBackend = selectedAssistantBackend;
    const enabled_skills_to_send = guidEnabledSkills ?? assistantDefaultSkillIds;
    const excludeBuiltinSkills = guidDisabledBuiltinSkills ?? assistantDefaultDisabledBuiltinSkillIds;
    const selectedAllMcpServerIds = selectedMcpServerIds ?? [];
    // Resolve renderer-visible @kb:<name> tokens to MCP server ids (`kb-<id>`)
    // via the page-level resolver; legacy @kb:<id> tokens from in-flight
    // sessionStorage drafts are appended as a one-shot fallback. Both forms
    // dedupe against each other and against the user's pre-selected MCP ids.
    const inputKbMcpIds = extractKbMcpServerIdsFromInput(
      input,
      (name, isShared) => resolveKbIdRef.current?.(name, isShared),
      {
        legacyKbTokens: findAllKbTokens(input),
        knownKbIds,
      }
    );
    // Hidden KB hint: when the user @-mentions a KB in this turn, silently
    // append a Chinese instruction to the user message body so the LLM
    // routes the question through knowledge-server's `chat` tool (one call
    // per cited KB, all sharing this turn's threadId). The user does NOT
    // see the hint in the textarea (only the LLM does); the textarea still
    // shows just `baseText`. `buildKbTailHint` returns null when no KB is
    // cited, in which case `finalInput` is `baseText` unchanged.
    //
    // We use the user-message channel rather than a system-prompt slot
    // because the current backend agent framework does not yet read
    // `conversation_overrides.system_prompt` — see the protocol-gap note
    // in `utils/kb/injectKbPrompt.ts`.
    const kbIdsForHint = inputKbMcpIds.filter((mcpId) => mcpId.startsWith('kb-')).map((mcpId) => mcpId.slice(3));
    // A fresh threadId per send: all `chat` calls for this turn (one per KB)
    // must share it, but separate sends must not leak retrieval context.
    const kbTailHint = kbIdsForHint.length > 0 ? buildKbTailHint(kbIdsForHint, uuid(36)) : null;
    const finalInput = kbTailHint ? `${baseText}${kbTailHint}` : baseText;
    const seenIdsLocal = new Set(selectedAllMcpServerIds);
    for (const mcpId of inputKbMcpIds) {
      if (seenIdsLocal.has(mcpId)) continue;
      seenIdsLocal.add(mcpId);
      selectedAllMcpServerIds.push(mcpId);
    }
    const selectedMcpServerIdSet = new Set(selectedAllMcpServerIds);
    const selectedUserMcpServerIds = availableMcpServers
      .filter((server) => selectedMcpServerIdSet.has(server.id) && server.builtin !== true)
      .map((server) => server.id);
    const selectedAllSessionMcpServers = availableMcpServers
      .filter((server) => selectedMcpServerIdSet.has(server.id))
      .map((server) => toSessionMcpServer(server));
    const selectedBuiltinSessionMcpServers = availableMcpServers
      .filter((server) => selectedMcpServerIdSet.has(server.id) && server.builtin === true)
      .map((server) => toSessionMcpServer(server));
    const defaultSelectedMcpServerIds = assistantDefaultMcpIds;
    const defaultSelectedUserMcpServerIds = availableMcpServers
      .filter((server) => (defaultSelectedMcpServerIds ?? []).includes(server.id) && server.builtin !== true)
      .map((server) => server.id);
    const assistantOverrideMcpIds =
      selectedMcpServerIds !== undefined ? [...selectedAllMcpServerIds] : [...(defaultSelectedMcpServerIds ?? [])];
    const selectedUserMcpServerIdsToSend =
      selectedMcpServerIds !== undefined ? selectedUserMcpServerIds : defaultSelectedUserMcpServerIds;
    // The aionrs session snapshot carries every selected server; the ACP one
    // carries only the builtin ones (the ACP path resolves the rest from the
    // repo and would otherwise attach them twice).
    const selectedSessionMcpServersToSend =
      selectedMcpServerIds !== undefined
        ? selectedAllSessionMcpServers
        : availableMcpServers
            .filter((server) => (defaultSelectedMcpServerIds ?? []).includes(server.id))
            .map((server) => toSessionMcpServer(server));
    const selectedBuiltinSessionMcpServersToSend =
      selectedMcpServerIds !== undefined
        ? selectedBuiltinSessionMcpServers
        : availableMcpServers
            .filter((server) => (defaultSelectedMcpServerIds ?? []).includes(server.id))
            .map((server) => toSessionMcpServer(server));

    /**
     * Force-attach the built-in ask-user server.
     *
     * The backend loads ONLY the MCP servers a conversation explicitly selects
     * — it never pulls in every enabled server — and it hard-excludes builtin
     * rows from the repo-backed resolver (`mcp_resolve.rs`:
     * `if !selected || row.builtin { continue; }`). A builtin server can
     * therefore only reach the agent through the inline session snapshot built
     * here.
     *
     * Without this, an assistant pinned to a fixed MCP set that predates the
     * ask-user server would never expose the tool, and the agent could not ask
     * the user anything. Attaching it here is what makes the feature work for
     * every assistant, without asking each user to re-pick their MCP servers.
     */
    const askUserServer = resolveAskUserServerToAttach(
      availableMcpServers,
      selectedSessionMcpServersToSend.map((server) => server.id)
    );
    if (askUserServer) {
      const askUserSessionServer = toSessionMcpServer(askUserServer);
      selectedSessionMcpServersToSend.push(askUserSessionServer);
      if (!selectedBuiltinSessionMcpServersToSend.some((server) => server.id === askUserServer.id)) {
        selectedBuiltinSessionMcpServersToSend.push(askUserSessionServer);
      }
      // The id also travels in `mcp_ids` so the backend's snapshot records it.
      if (!assistantOverrideMcpIds.includes(askUserServer.id)) {
        assistantOverrideMcpIds.push(askUserServer.id);
      }
    }

    /**
     * Force-attach the built-in notes server.
     *
     * Same reasoning as the ask-user server: a builtin row never reaches the
     * agent through the repo-backed resolver, so the only way in is the inline
     * session snapshot built here. The user's own notes are a first-class
     * capability — an agent that cannot read them is working blind when the
     * user says "the note I wrote about X".
     */
    const notesServer = resolveNotesServerToAttach(
      availableMcpServers,
      selectedSessionMcpServersToSend.map((server) => server.id)
    );
    if (notesServer) {
      const notesSessionServer = toSessionMcpServer(notesServer);
      selectedSessionMcpServersToSend.push(notesSessionServer);
      if (!selectedBuiltinSessionMcpServersToSend.some((server) => server.id === notesServer.id)) {
        selectedBuiltinSessionMcpServersToSend.push(notesSessionServer);
      }
      // The id also travels in `mcp_ids` so the backend's snapshot records it.
      if (!assistantOverrideMcpIds.includes(notesServer.id)) {
        assistantOverrideMcpIds.push(notesServer.id);
      }
    }

    // `current_model` is the aionrs provider selection and means nothing to a
    // CLI agent, which owns its own model list. Used as a blanket fallback it
    // leaked into the FIRST turn of every CLI conversation: before the agent's
    // catalog has been probed the two preceding options are empty, so a brand
    // new Antigravity conversation started with e.g. `gemini-3.1-pro-preview`
    // — a provider model agy has never heard of — and the turn failed with
    // USER_LLM_PROVIDER_MODEL_NOT_FOUND. Once the catalog lands the second
    // option wins, which is why it only ever reproduced on first use.
    //
    // Omitting it lets the agent start on its own default, which is what a user
    // who has not picked a model means. The cron dialog already gates the same
    // value this way (`resolvedBackend !== 'aionrs' → undefined`).
    const assistantOverrideModel =
      selectedAcpModel ||
      currentAcpCachedModelInfo?.current_model_id ||
      (assistantBackend === 'aionrs' ? current_model?.use_model : undefined) ||
      undefined;
    const assistantOverrides = {
      model: assistantOverrideModel,
      permission: selectedMode || undefined,
      thought_level: selectedThoughtLevelValue || undefined,
      skill_ids: enabled_skills_to_send,
      disabled_builtin_skill_ids: excludeBuiltinSkills,
      mcp_ids: assistantOverrideMcpIds,
    };

    if (assistantBackend === 'aionrs') {
      if (!current_model) {
        Message.warning(t('conversation.noModelConfigured'));
        return;
      }
      try {
        const conversation = await ipcBridge.conversation.create.invoke({
          // 会话名 = 用户的第一条消息派生出的标题 —— 与知识库微应用同一份规则
          // （`buildConversationName`），两个入口在侧栏里显示的名字形态一致。
          name: buildConversationName(baseText),
          model: current_model,
          assistant: {
            id: assistantConversationId,
            locale: localeKey,
            conversation_overrides: assistantOverrides,
          },
          extra: {
            default_files: files.map(chatFileRefPath),
            workspace: finalWorkspace,
            custom_workspace: isCustomWorkspace,
            selected_mcp_server_ids: selectedUserMcpServerIdsToSend,
            selected_session_mcp_servers: selectedSessionMcpServersToSend,
          },
        });

        if (!conversation || !conversation.id) {
          Message.error(t('conversation.createFailed'));
          return;
        }

        // The guid page's subagent switch decides whether the conversation we
        // are about to open gets the `subagent_*` tools. Enabling it here
        // (before the first message is sent) means the very first turn can
        // already delegate work.
        await enableSubagentForConversation(conversation.id);

        if (isCustomWorkspace) {
          updateWorkspaceTime(finalWorkspace);
        }

        if (assistantConversationId) {
          await Promise.all([
            swrMutate(`guid.assistant.detail.${assistantConversationId}.${localeKey}`),
            swrMutate('assistants.list'),
          ]);
        }

        emitter.emit('chat.history.refresh');

        const initialMessage = {
          input: finalInput,
          files: files.length > 0 ? files : undefined,
          ...(injectSkills.length > 0 ? { inject_skills: injectSkills } : {}),
        };
        sessionStorage.setItem(`aionrs_initial_message_${conversation.id}`, JSON.stringify(initialMessage));

        await navigate(`/conversation/${conversation.id}`);
      } catch (error: unknown) {
        console.error('Failed to create Aion CLI conversation:', error);
        throw error;
      }
      return;
    }

    try {
      const conversation = await ipcBridge.conversation.create.invoke({
        name: buildConversationName(baseText),
        assistant: {
          id: assistantConversationId,
          locale: localeKey,
          conversation_overrides: assistantOverrides,
        },
        extra: {
          workspace: finalWorkspace,
          custom_workspace: isCustomWorkspace,
          default_files: files.map(chatFileRefPath),
          selected_mcp_server_ids: selectedUserMcpServerIdsToSend,
          // The ACP path resolves non-builtin servers from the repo itself and
          // would attach them twice if they rode the snapshot; only the
          // builtin ones (including the force-attached ask-user server) do.
          selected_session_mcp_servers: selectedBuiltinSessionMcpServersToSend,
        },
      });
      if (!conversation || !conversation.id) {
        console.error('Failed to create ACP conversation - conversation object is null or missing id');
        return;
      }

      await enableSubagentForConversation(conversation.id);

      if (isCustomWorkspace) {
        updateWorkspaceTime(finalWorkspace);
      }

      if (assistantConversationId) {
        await Promise.all([
          swrMutate(`guid.assistant.detail.${assistantConversationId}.${localeKey}`),
          swrMutate('assistants.list'),
        ]);
      }

      emitter.emit('chat.history.refresh');

      const initialMessage = {
        input: finalInput,
        files: files.length > 0 ? files : undefined,
        ...(injectSkills.length > 0 ? { inject_skills: injectSkills } : {}),
      };
      sessionStorage.setItem(`acp_initial_message_${conversation.id}`, JSON.stringify(initialMessage));

      await navigate(`/conversation/${conversation.id}`);
    } catch (error: unknown) {
      console.error('Failed to create ACP conversation:', error);
      throw error;
    }
  }, [
    input,
    files,
    dir,
    selectedAssistantId,
    selectedAssistantBackend,
    selectedMode,
    selectedAcpModel,
    selectedThoughtLevelValue,
    currentAcpCachedModelInfo,
    current_model,
    guidDisabledBuiltinSkills,
    guidEnabledSkills,
    injectableSkillNames,
    assistantDefaultSkillIds,
    assistantDefaultDisabledBuiltinSkillIds,
    availableMcpServers,
    selectedMcpServerIds,
    assistantDefaultMcpIds,
    knownKbIds,
    navigate,
    t,
    localeKey,
    enableSubagentForConversation,
  ]);

  const sendMessageHandler = useCallback(() => {
    if (loading || sendingRef.current) return;
    sendingRef.current = true;
    setLoading(true);
    handleSend()
      .then(() => {
        setInput('');
        setMentionOpen(false);
        setMentionQuery(null);
        setMentionSelectorOpen(false);
        setMentionActiveIndex(0);
        setFiles([]);
        setDir('');
      })
      .catch((error) => {
        console.error('Failed to send message:', error);
        Message.error(getConversationCreateErrorMessage(error, t));
      })
      .finally(() => {
        sendingRef.current = false;
        setLoading(false);
      });
  }, [
    loading,
    handleSend,
    setLoading,
    setInput,
    setMentionOpen,
    setMentionQuery,
    setMentionSelectorOpen,
    setMentionActiveIndex,
    setFiles,
    setDir,
    t,
  ]);

  // Calculate button disabled state — allow send when there are pending files
  // even with empty text; the backend receives the file refs as content.
  const isButtonDisabled = loading || (!input.trim() && files.length === 0) || !selectedAssistantId;

  return {
    handleSend,
    sendMessageHandler,
    isButtonDisabled,
  };
};
