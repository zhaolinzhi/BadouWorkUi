/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MarkdownView from '@/renderer/components/Markdown';

const copyTextMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('@/renderer/components/Markdown/ShadowView', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/renderer/components/media/LocalImageView', () => ({
  __esModule: true,
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

vi.mock('@/renderer/utils/chat/latexDelimiters', () => ({
  convertLatexDelimiters: (text: string) => text,
}));

vi.mock('@/renderer/utils/platform', () => ({
  openExternalUrl: vi.fn(),
}));

vi.mock('@/renderer/utils/ui/clipboard', () => ({
  copyText: copyTextMock,
}));

vi.mock('@arco-design/web-react', () => ({
  Button: ({
    children,
    icon,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: React.ReactNode }) => (
    <button type='button' {...props}>
      {icon}
      {children}
    </button>
  ),
  Message: {
    error: vi.fn(),
  },
  Tooltip: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

/*
 * icon-park 只需要部分 mock —— 但共享层的 `AppIcon`（`AiMarkdown` 里用到）
 * 会 import 一整套图标，少一个就会在模块加载时抛「No xxx export」。
 *
 * 所以用 `importOriginal` 展开真实实现，只把要断言的换成 stub。
 */
vi.mock('@icon-park/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@icon-park/react')>();
  return {
    ...actual,
    Copy: () => <span data-testid='copy-icon' />,
    Down: () => <span data-testid='down-icon' />,
    Up: () => <span data-testid='up-icon' />,
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

const REPORT_PATH = '/Users/me/work/report.docx';

describe('MarkdownView bare file paths', () => {
  beforeEach(() => {
    copyTextMock.mockClear();
  });

  it('turns a bare absolute path in prose into a clickable file link', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{`文件在 ${REPORT_PATH} 这里`}</MarkdownView>);

    fireEvent.click(screen.getByRole('button', { name: REPORT_PATH }));
    expect(onLocalFileLink).toHaveBeenCalledWith(REPORT_PATH, expect.objectContaining({ filePath: REPORT_PATH }));
  });

  it('leaves prose without a path alone', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'这里没有文件路径'}</MarkdownView>);

    expect(screen.queryByRole('button', { name: /report\.docx/ })).not.toBeInTheDocument();
  });

  it('does not turn a URL into a file link', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'见 https://example.com/a/b.js'}</MarkdownView>);

    expect(onLocalFileLink).not.toHaveBeenCalled();
  });

  it('lists the files a fenced code block mentions as clickable links below it', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'```\n' + REPORT_PATH + '\n```'}</MarkdownView>);

    const links = screen.getByTestId('code-block-file-links');
    expect(links).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'report.docx' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(REPORT_PATH, expect.objectContaining({ filePath: REPORT_PATH }));
  });

  it('lists the path a shell command quotes as a clickable link', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'```bash\nopen "' + REPORT_PATH + '"\n```'}</MarkdownView>);

    expect(screen.getByTestId('code-block-file-links')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'report.docx' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(REPORT_PATH, expect.objectContaining({ filePath: REPORT_PATH }));
  });

  it('renders no file links for a code block that mentions no file', () => {
    render(<MarkdownView onLocalFileLink={vi.fn()}>{'```bash\nls -la\n```'}</MarkdownView>);

    expect(screen.queryByTestId('code-block-file-links')).not.toBeInTheDocument();
  });

  it('turns a path in an inline code span into a clickable link', () => {
    const onLocalFileLink = vi.fn();

    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'路径：`' + REPORT_PATH + '`'}</MarkdownView>);

    fireEvent.click(screen.getByRole('button', { name: REPORT_PATH }));
    expect(onLocalFileLink).toHaveBeenCalledWith(REPORT_PATH, expect.objectContaining({ filePath: REPORT_PATH }));
  });

  it('resolves the assistant shorthand against the workspace', () => {
    const onLocalFileLink = vi.fn();
    const workspace = '/tmp/ws/claude-temp-1d1240e5';

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink} workspace={workspace}>
        {'路径：`~/.../claude-temp-1d1240e5/accounts.txt`'}
      </MarkdownView>
    );

    fireEvent.click(screen.getByRole('button', { name: '~/.../claude-temp-1d1240e5/accounts.txt' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(
      `${workspace}/accounts.txt`,
      expect.objectContaining({ filePath: `${workspace}/accounts.txt` })
    );
  });

  it('resolves the shorthand the assistant actually writes (leading ellipsis)', () => {
    const onLocalFileLink = vi.fn();
    const workspace = '/tmp/ws/claude-temp-1d1240e5';

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink} workspace={workspace}>
        {'路径：`.../claude-temp-1d1240e5/accounts.txt`'}
      </MarkdownView>
    );

    fireEvent.click(screen.getByRole('button', { name: '.../claude-temp-1d1240e5/accounts.txt' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(
      `${workspace}/accounts.txt`,
      expect.objectContaining({ filePath: `${workspace}/accounts.txt` })
    );
  });

  it('leaves an unresolvable shorthand as plain text', () => {
    const onLocalFileLink = vi.fn();

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink} workspace='/tmp/ws/other'>
        {'路径：`~/.../some-other-dir/accounts.txt`'}
      </MarkdownView>
    );

    expect(screen.queryByRole('button', { name: /accounts\.txt/ })).not.toBeInTheDocument();
  });

  it('links a bare file name when it matches a file the assistant wrote', () => {
    const onLocalFileLink = vi.fn();
    const knownFiles = new Map([['aioncore-notes.md', '/tmp/ws/claude-temp-1d1240e5/aioncore-notes.md']]);

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink} knownFiles={knownFiles}>
        {'文件路径：`aioncore-notes.md`'}
      </MarkdownView>
    );

    fireEvent.click(screen.getByRole('button', { name: 'aioncore-notes.md' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(
      '/tmp/ws/claude-temp-1d1240e5/aioncore-notes.md',
      expect.objectContaining({ filePath: '/tmp/ws/claude-temp-1d1240e5/aioncore-notes.md' })
    );
  });

  it('keeps a bare name as plain text when it matches no written file', () => {
    render(<MarkdownView onLocalFileLink={vi.fn()}>{'文件路径：`ghost.md`'}</MarkdownView>);

    expect(screen.queryByRole('button', { name: /ghost\.md/ })).not.toBeInTheDocument();
  });
});
