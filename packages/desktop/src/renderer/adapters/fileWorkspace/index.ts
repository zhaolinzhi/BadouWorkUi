/**
 * 桌面侧 `@badouwork/file-workspace` 适配层汇总导出。
 *
 * 阶段 3c 的接线只从这里取能力，不直接依赖内部文件路径。
 */

// peKey 身份桥
export { ancestorRels, joinRel, keyToRef, parentRel, peKey } from './peRef';
export type { DirRef, PeKey } from './peRef';

// 树：roots 构造、数据源、持久化通道
export { toAionRoots } from './tree/aionTreeRoots';
export { createAionTreeSource } from './tree/aionTreeSource';
export type { AionRootStatus, AionTreeSource, AionTreeSourceOptions } from './tree/aionTreeSource';
export { createAionStateAdapter } from './tree/aionStateAdapter';
export type { AionStateAdapterOptions } from './tree/aionStateAdapter';

// 搜索
export { createAionSearchSource } from './searchSource';
export type { AionSearchSource, AionSearchSourceOptions } from './searchSource';

// 右键菜单项
export { createAionContextMenuItems } from './contextMenuItems';
export type { AionContextMenuHandlers } from './contextMenuItems';

// 传输层：订阅聚合、delta 翻译
export {
  applyActiveSubscriptionNotification,
  createSubscriptionRegistry,
  getActiveSubscriptionRegistry,
  notifyActiveSubscriptionReconnect,
  resetActiveSubscriptionRegistry,
  setActiveSubscriptionRegistry,
} from './transport/subscriptionRegistry';
export type {
  SubscribeResult,
  SubscriptionHandlers,
  SubscriptionPort,
  SubscriptionRegistry,
  SubscriptionRegistryOptions,
} from './transport/subscriptionRegistry';
export { translateDelta } from './transport/translateDelta';
export type { DeltaChange } from './transport/translateDelta';

// 文案与主题桥
export { createAionLabels } from './bridges/aionLabels';
export { fallbackLabels } from './bridges/labelsFallback';
export { AION_THEME_VAR_KEYS, AION_THEME_VARS } from './bridges/themeVars';
