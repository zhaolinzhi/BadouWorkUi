/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TokenUsageData } from '@/common/config/storage';
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

export interface ContextUsageContextValue {
  /** 主智能体累计已用的上下文 token；null 表示尚未收到用量数据。 */
  tokenUsage: TokenUsageData | null;
  /** Agent 上报的上下文窗口大小；<= 0 表示未知。 */
  context_limit: number;
  /** 写入用量。由 useAcpMessage 在收到 acp_context_usage 帧时调用。 */
  setUsage: (usage: TokenUsageData | null, limit: number) => void;
}

/**
 * Provider 缺失时返回的兜底值——头部 pill 因此退化为加载态而不是崩溃。
 */
const EMPTY: ContextUsageContextValue = {
  tokenUsage: null,
  context_limit: 0,
  setUsage: () => {},
};

const ContextUsageContext = createContext<ContextUsageContextValue | null>(null);

export const ContextUsageProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [tokenUsage, setTokenUsage] = useState<TokenUsageData | null>(null);
  const [contextLimit, setContextLimit] = useState<number>(0);

  const setUsage = useCallback((usage: TokenUsageData | null, limit: number) => {
    setTokenUsage(usage);
    setContextLimit(limit);
  }, []);

  const value = useMemo<ContextUsageContextValue>(
    () => ({ tokenUsage, context_limit: contextLimit, setUsage }),
    [tokenUsage, contextLimit, setUsage]
  );

  return <ContextUsageContext.Provider value={value}>{children}</ContextUsageContext.Provider>;
};

/**
 * 读取上下文用量。Provider 缺失时返回空值而非抛异常——
 * 头部与发送按钮旁的圆环都可能渲染在没有 Provider 的子树里。
 */
export const useContextUsage = (): ContextUsageContextValue => useContext(ContextUsageContext) ?? EMPTY;

export default ContextUsageContext;
