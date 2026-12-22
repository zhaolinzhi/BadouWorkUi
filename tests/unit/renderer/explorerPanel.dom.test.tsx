/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Real arco `Tree` interaction tests for ExplorerPanel — the roundtrip that the
 * store-only tests missed: clicking a directory's expand switcher must fire
 * onExpand → store → controlled expandedKeys re-render → children appear. A
 * regression guard for the fatal "dirs render as un-expandable leaves" bug
 * (fixed by providing arco `loadMore`).
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock('@/renderer/pages/conversation/explorer/monitorTransport', () => ({ initExplorerRuntime: () => ({}) }));
// Pin the WebUI branch (jsdom already has no `window.electronAPI`, so this only
// makes the current behavior explicit) — the more-button test relies on it.
vi.mock('@/renderer/utils/platform', () => ({ isElectronDesktop: () => false }));

import type { DirRef, Entry, PeKey } from '@/renderer/pages/conversation/explorer/explorerModel';
import { peKey, refToKey } from '@/renderer/pages/conversation/explorer/explorerModel';
import type { MonitorPort } from '@/renderer/pages/conversation/explorer/explorerStore';
import {
  applyMonitorNotification,
  configureExplorerStore,
  resetExplorerStore,
  select,
  setExpandedKeys,
} from '@/renderer/pages/conversation/explorer/explorerStore';
import { ExplorerPanel } from '@/renderer/pages/conversation/explorer/ExplorerPanel';

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const dir = (name: string): Entry => ({ name, kind: 'dir' });
const file = (name: string): Entry => ({ name, kind: 'file' });

const makePort = (snapshots: Record<PeKey, Entry[]>): MonitorPort => ({
  subscribe: async (refs: DirRef[]) => ({
    snapshots: refs.map((r) => ({ target: r, entries: snapshots[refToKey(r)] ?? [] })),
  }),
  unsubscribe: () => {},
});

beforeEach(() => {
  resetExplorerStore();
  localStorage.clear();
});
afterEach(() => cleanup());

describe('ExplorerPanel arco expand roundtrip', () => {
  it('renders a directory as a non-leaf expandable node (loadMore regression) and expands it via the controlled expandedKeys roundtrip', async () => {
    // NOTE: arco's internal switcher-click wiring is not reproducible under jsdom
    // (fireEvent does not reach it); that click→onExpand path is verified live via
    // agent-browser. Here we assert the two halves jsdom CAN prove with real arco:
    // (1) the loadMore fix makes a dir a non-leaf (expandable), and (2) the
    // controlled `expandedKeys` (what onExpand feeds back through the store)
    // re-renders arco with the dir's children.
    configureExplorerStore(
      makePort({
        [peKey('pe1', '')]: [dir('sub'), file('a.ts')],
        [peKey('pe1', 'sub')]: [file('deep.ts')],
      })
    );
    render(<ExplorerPanel projectId='p1' roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]} />);

    // Root auto-expands → its children appear; 'sub' is expandable, not a leaf.
    expect(await screen.findByText('sub')).toBeInTheDocument();
    expect(screen.getByText('a.ts')).toBeInTheDocument();
    expect(screen.getByText('sub').closest('.arco-tree-node')?.className).not.toContain('is-leaf');
    expect(screen.queryByText('deep.ts')).not.toBeInTheDocument();

    // Drive the same store action onExpand feeds back → controlled expandedKeys
    // updates → arco re-renders with 'sub' expanded and its child visible.
    await act(async () => {
      setExpandedKeys([peKey('pe1', ''), peKey('pe1', 'sub')]);
      await flush();
    });
    expect(await screen.findByText('deep.ts')).toBeInTheDocument();
  });

  it('renders file nodes as leaves (no expand switcher content)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('only.ts')] }));
    render(<ExplorerPanel projectId='p1' roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]} />);
    const fileNode = (await screen.findByText('only.ts')).closest('.arco-tree-node');
    expect(fileNode?.className).toContain('is-leaf');
  });
});

describe('ExplorerPanel reveal highlight + scroll-into-view', () => {
  it('opts the tree into the workspace-tree selected-node highlight', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const { container } = render(
      <ExplorerPanel projectId='p1' roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]} />
    );
    await screen.findByText('a.ts');
    // The `workspace-tree` class enables the full-row selected background
    // (arco-override.css → --color-fill-3).
    expect(container.querySelector('.workspace-tree')).toBeTruthy();
  });

  it('scrolls the selected node into view once it is in the DOM', async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy; // jsdom has no scrollIntoView
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    render(<ExplorerPanel projectId='p1' roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]} />);
    await screen.findByText('a.ts');

    // Reveal-equivalent: select the file → its node gets .arco-tree-node-selected
    // → the effect scrolls it into view.
    await act(async () => {
      select(peKey('pe1', 'a.ts'));
      await flush();
    });
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('does not re-scroll when only treeData changes, but re-scrolls on a new selection', async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts'), file('c.ts')] }));
    render(<ExplorerPanel projectId='p1' roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]} />);
    await screen.findByText('a.ts');

    await act(async () => {
      select(peKey('pe1', 'a.ts'));
      await flush();
    });
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // treeData changes (sibling added) but the selection is unchanged → the
    // scrolledSelectionRef guard prevents a repeat scroll.
    await act(async () => {
      applyMonitorNotification('fs/delta', {
        target: { pe_id: 'pe1', relative_path: '' },
        changes: [{ op: 'added', name: 'b.ts', kind: 'file' }],
      });
      await flush();
    });
    expect(await screen.findByText('b.ts')).toBeInTheDocument(); // treeData really changed
    expect(scrollSpy).toHaveBeenCalledTimes(1); // not re-scrolled

    // A new selection scrolls again.
    await act(async () => {
      select(peKey('pe1', 'c.ts'));
      await flush();
    });
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });
});

describe('ExplorerPanel contextMenuItems (host-injected items)', () => {
  it('renders the custom item and calls onSelect with the node context', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const onSelect = vi.fn();
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', onSelect }]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    fireEvent.click(await screen.findByText('Custom X'));
    expect(onSelect).toHaveBeenCalledWith({
      peId: 'pe1',
      relativePath: 'a.ts',
      name: 'a.ts',
      isFile: true,
      isRoot: false,
    });
  });

  it('places the custom item after "Add to chat"', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        onAddToChat={() => {}}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', onSelect: () => {} }]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    const menu = (await screen.findByText('Custom X')).closest('[role="menu"]');
    // 菜单在 Dropdown 里时 Arco 的前缀是 `arco-dropdown-menu`（不是 `arco-menu`），
    // 项类名为 `arco-dropdown-menu-item`；querySelectorAll 按文档序返回 = 菜单顺序。
    const labels = [...(menu?.querySelectorAll('.arco-dropdown-menu-item') ?? [])].map((el) => el.textContent);
    const addToChat = labels.indexOf('conversation.explorer.contextMenu.addToChat');
    const custom = labels.indexOf('Custom X');
    expect(addToChat).toBeGreaterThanOrEqual(0);
    expect(custom).toBeGreaterThan(addToChat);
  });

  it('does not open preview when the custom item is clicked (stopPropagation guard)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const onOpenFile = vi.fn();
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        onOpenFile={onOpenFile}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', onSelect: () => {} }]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    fireEvent.click(await screen.findByText('Custom X'));
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('opens the menu when only a custom item is present (no built-in item)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', onSelect: () => {} }]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    expect(await screen.findByText('Custom X')).toBeTruthy();
  });

  it('hides the custom item for nodes the host declines (empty array)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={() => []}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    expect(await screen.findByText('a.ts')).toBeTruthy();
    expect(screen.queryByText('Custom X')).toBeNull();
  });

  it('does not fire onSelect for a disabled custom item', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const onSelect = vi.fn();
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', disabled: true, onSelect }]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    fireEvent.click(screen.getByText('Custom X'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('reports the pe-root node context (isRoot, empty relativePath) and lets the host decline per node', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const onSelect = vi.fn();
    const custom = { key: 'custom-x', label: 'Custom X', onSelect };
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={(node) => (node.isRoot ? [] : [custom])}
      />
    );

    // Root node 'app' (role: 'workspace' → isRoot, not a leaf → isFile false):
    // the host declines → no dropdown is mounted at all (hasMenu false).
    fireEvent.contextMenu(await screen.findByText('app'));
    expect(screen.queryByText('Custom X')).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();

    // File node: the host returns the item → menu mounts, context is exact.
    fireEvent.contextMenu(screen.getByText('a.ts'));
    fireEvent.click(await screen.findByText('Custom X'));
    expect(onSelect).toHaveBeenCalledWith({
      peId: 'pe1',
      relativePath: 'a.ts',
      name: 'a.ts',
      isFile: true,
      isRoot: false,
    });
  });

  it('does not silently mis-dispatch when the host returns duplicate keys (second item wins)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const first = vi.fn();
    const second = vi.fn();
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        contextMenuItems={() => [
          { key: 'dup', label: 'Dup First', onSelect: first },
          { key: 'dup', label: 'Dup Second', onSelect: second },
        ]}
      />
    );
    fireEvent.contextMenu(await screen.findByText('a.ts'));
    fireEvent.click(await screen.findByText('Dup Second'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('offers custom items from the WebUI more button (showWebActions branch)', async () => {
    configureExplorerStore(makePort({ [peKey('pe1', '')]: [file('a.ts')] }));
    const onSelect = vi.fn();
    const onOpenFile = vi.fn();
    render(
      <ExplorerPanel
        projectId='p1'
        roots={[{ pe_id: 'pe1', title: 'app', role: 'workspace' }]}
        onOpenFile={onOpenFile}
        contextMenuItems={() => [{ key: 'custom-x', label: 'Custom X', onSelect }]}
      />
    );

    await screen.findByText('a.ts');
    const moreButton = screen.getAllByLabelText('common.more').at(-1);
    expect(moreButton).toBeDefined();
    fireEvent.click(moreButton!);
    fireEvent.click(await screen.findByText('Custom X'));

    expect(onSelect).toHaveBeenCalledWith({
      peId: 'pe1',
      relativePath: 'a.ts',
      name: 'a.ts',
      isFile: true,
      isRoot: false,
    });
    // The stopPropagation guard must hold on the WebUI path too.
    expect(onOpenFile).not.toHaveBeenCalled();
  });
});
