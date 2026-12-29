import { describe, expect, it } from 'vitest';
import { ipcBridge } from '@/common';

describe('fileOpen bridge', () => {
  it('exposes the emitter and the pending-claim provider', () => {
    expect(typeof ipcBridge.fileOpen.received.emit).toBe('function');
    expect(typeof ipcBridge.fileOpen.received.on).toBe('function');
    expect(typeof ipcBridge.fileOpen.claimPending.invoke).toBe('function');
    expect(typeof ipcBridge.fileOpen.claimPending.provider).toBe('function');
  });
});
