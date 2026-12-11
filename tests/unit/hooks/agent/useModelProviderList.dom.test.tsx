import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { mutate } from 'swr';

const { listProvidersInvoke } = vi.hoisted(() => ({ listProvidersInvoke: vi.fn() }));

vi.mock('@/common', () => ({
  ipcBridge: {
    mode: {
      listProviders: { invoke: listProvidersInvoke },
    },
  },
}));

import { useProvidersQuery, writeProvidersCache } from '@/renderer/hooks/agent/useModelProviderList';

function Probe() {
  const { data } = useProvidersQuery();
  return <div data-testid='ids'>{(data ?? []).map((provider) => provider.id).join(',')}</div>;
}

beforeEach(async () => {
  listProvidersInvoke.mockReset();
  // The SWR cache is global — drop it so each test starts from nothing.
  await mutate(() => true, undefined, { revalidate: false });
});

afterEach(async () => {
  await mutate(() => true, undefined, { revalidate: false });
});

describe('writeProvidersCache', () => {
  it('publishes the list to a mounted picker without asking the backend again', async () => {
    listProvidersInvoke.mockResolvedValue([{ id: 'openai', name: 'OpenAI', models: ['gpt-4o'] }]);
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('ids').textContent).toBe('openai'));

    await act(async () => {
      await writeProvidersCache([
        { id: 'openai', name: 'OpenAI', models: ['gpt-4o'] },
        { id: 'newapi-default', name: '默认', models: ['deepseek-v4-flash'] },
      ]);
    });

    expect(screen.getByTestId('ids').textContent).toBe('openai,newapi-default');
    // The whole point of writing the cache: no second round-trip.
    expect(listProvidersInvoke).toHaveBeenCalledTimes(1);
  });

  it('keeps the providers the picker would otherwise filter out', async () => {
    listProvidersInvoke.mockResolvedValue([]);
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('ids').textContent).toBe(''));

    await act(async () => {
      await writeProvidersCache([{ id: 'disabled', name: 'Disabled', models: [], enabled: false }]);
    });

    // `useModelProviderList` drops disabled providers and providers without a
    // usable model — but the cache holds the raw list, so the settings modal
    // can still show them.
    expect(screen.getByTestId('ids').textContent).toBe('disabled');
  });

  it('publishes the list even while the backend has not answered', async () => {
    // The backend may still be restarting when the login finishes, so the
    // cache must be able to hold the list on its own.
    listProvidersInvoke.mockReturnValue(new Promise(() => {}));
    render(<Probe />);

    await act(async () => {
      await writeProvidersCache([{ id: 'newapi-default', name: '默认', models: ['deepseek-v4-flash'] }]);
    });

    expect(screen.getByTestId('ids').textContent).toBe('newapi-default');
  });
});
