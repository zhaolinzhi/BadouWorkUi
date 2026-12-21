/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 会议录音的共享类型。
 *
 * camelCase 的业务类型住在 `@common/adapter/recordingMapper` —— 那里同时
 * 放着后端 snake_case → camelCase 的转换函数，类型与转换必须同源。
 * 这个文件只做 re-export，老的引用路径继续可用。
 */
export type { MeetingRecording, RecordingChunk, RecordingPolishStatus } from '@/common/adapter/recordingMapper';
export type { RecordingChunkStatus } from '@/common/adapter/recordingMapper';
