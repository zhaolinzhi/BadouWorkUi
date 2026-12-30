/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ICreateConversationParams } from '@/common/adapter/ipcBridge';
import type { TProviderWithModel } from '@/common/config/storage';
import { pickDefaultAssistantSelectionKey, resolveAssistantDefaultModelId } from '@/common/types/agent/assistantTypes';
import { getAvailableModels } from '@/common/utils/modelCapabilities';
import { fetchProviders } from '@renderer/hooks/agent/useModelProviderList';

/** 输入框草稿按会话类型分桶 —— 只有这三种会话有输入框。 */
export type ConversationAgentType = 'aionrs' | 'acp' | 'codex';

/** 助手报的 agent 类型可能是任何字符串，落到这三种之外的按 aionrs 处理。 */
const normalizeAgentType = (type: string | undefined): ConversationAgentType => {
  if (type === 'acp' || type === 'codex' || type === 'aionrs') return type;
  return 'aionrs';
};

/**
 * 拆出「文件所在目录」与「文件名」。
 *
 * **不能**用 Node 的 `path` —— renderer 跑在浏览器上下文里（主窗口
 * `nodeIntegration` 没开），vite 会把 `path` 这个内建模块替换成浏览器兼容的
 * 空模块（生产构建是 `export default {}`，dev 是访问即抛错的 Proxy），
 * `path.dirname` 在运行时直接炸掉。AGENTS.md 的进程边界也是这么定的：
 * renderer 不许碰 Node.js API。
 *
 * 所以自己切字符串：系统交过来的路径只有两种形态（POSIX 的 `/` 与
 * Windows 的 `\`），两种分隔符都要认。
 */
const splitWorkspaceAndFileName = (filePath: string): { workspace: string; fileName: string } => {
  // 末尾的分隔符是目录的写法，不是文件的写法 —— 先去掉再切。
  const normalized = filePath.replace(/[\\/]+$/, '');
  const separatorIndex = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (separatorIndex < 0) {
    // 相对路径，没有目录部分 —— 与 node 的 `path.dirname` 一致（'.'）。
    return { workspace: '.', fileName: normalized };
  }
  const fileName = normalized.slice(separatorIndex + 1);
  let workspace = normalized.slice(0, separatorIndex);
  // 根目录下的文件：'/a.md' → '/'；盘符根目录：'C:\a.md' → 'C:\'。
  if (workspace === '') workspace = '/';
  else if (/^[A-Za-z]:$/.test(workspace)) workspace += '\\';
  return { workspace, fileName };
};

export type CreatedConversation = {
  conversationId: string;
  /** 会话类型（'aionrs' / 'acp' / 'codex'）—— 决定文件写进哪个输入框草稿桶。 */
  agentType: ConversationAgentType;
};

/**
 * 以文件所在目录为工作区建一个会话。
 *
 * 助手 / 模型的解析走的是 guid 页同一条路（`pickDefaultAssistantSelectionKey`
 * + `resolveAssistantDefaultModelId`），不另发明一套 —— 两条入口对同一个助手
 * 必须算出同一个模型。
 *
 * aionrs 助手没有可用模型时**直接抛错**：建一个必然失败的会话没有意义，
 * 上层会退回到"用系统默认应用打开"。
 */
export const createConversationForFile = async (filePath: string, locale: string): Promise<CreatedConversation> => {
  const assistants = await ipcBridge.assistants.list.invoke();
  const assistantId = pickDefaultAssistantSelectionKey(assistants ?? []);
  if (!assistantId) {
    throw new Error('no assistant is available to open the document');
  }

  const assistant = (assistants ?? []).find((item) => item.id === assistantId);
  const agentType = normalizeAgentType(assistant?.agent?.type);
  const detail = await ipcBridge.assistants.get.invoke({ id: assistantId, locale });

  // 只放 `ICreateConversationParams.assistant.conversation_overrides` 里声明了的字段
  // —— 内联字面量会触发 TS 的多余属性检查。
  // 显式标注类型 —— `conversation_overrides` 里没有 `thought_level`，写成
  // `Record<string, unknown>` 会让 TS 的内联字面量检查放过它，掩盖"传了个后端
  // 不认的字段"这个问题。
  const overrides: NonNullable<NonNullable<ICreateConversationParams['assistant']>['conversation_overrides']> = {
    permission: detail.defaults.permission.mode === 'fixed' ? detail.defaults.permission.value : undefined,
    skill_ids: detail.defaults.skills.mode === 'fixed' ? (detail.defaults.skills.value ?? []) : [],
    disabled_builtin_skill_ids: detail.capabilities.default_disabled_builtin_skill_ids ?? [],
    mcp_ids: detail.defaults.mcps.mode === 'fixed' ? (detail.defaults.mcps.value ?? []) : [],
  };

  let model: TProviderWithModel | undefined;
  if (agentType === 'aionrs') {
    const modelId = resolveAssistantDefaultModelId(detail);
    const providers = await fetchProviders();
    // 与 guid 页同一个过滤：只认"有可用模型"的 provider，且模型名要在它的
    // models 列表里。缺这层过滤会挑中一个实际不可用的 provider。
    //
    // 用 common 层的 `getAvailableModels` 而不是 guid 页的 `hasAvailableModels` ——
    // 后者是页面私有代码，hooks/ 不该依赖某个页面的内部实现。
    const matched = modelId
      ? providers.find(
          (provider) => getAvailableModels(provider).length > 0 && provider.models.includes(modelId as string)
        )
      : undefined;
    if (!modelId || !matched) {
      throw new Error('no model is configured for the default assistant');
    }
    model = { ...matched, use_model: modelId };
    overrides.model = modelId;
  }

  const { workspace, fileName } = splitWorkspaceAndFileName(filePath);

  const conversation = await ipcBridge.conversation.create.invoke({
    name: fileName,
    model,
    assistant: {
      id: assistantId,
      locale,
      conversation_overrides: overrides,
    },
    extra: {
      workspace,
      custom_workspace: true,
      default_files: [fileName],
    },
  });

  if (!conversation?.id) {
    throw new Error('the conversation could not be created');
  }

  return { conversationId: conversation.id, agentType };
};
