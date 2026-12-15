/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Spin, Typography } from '@arco-design/web-react';
import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * The shell geometry the boot skeleton imitates.
 *
 * These must stay in sync with the real layout — `DESKTOP_COLLAPSED_WIDTH` in
 * `Layout.tsx` and `--titlebar-height` in `styles/themes/base.css` — or the
 * hand-off to the App shifts every element.
 *
 * Duplicated here rather than imported from `Layout.tsx` on purpose: importing
 * that module would drag the whole App into the boot gate's import graph, which
 * is exactly what `BackendStartupGate`'s render props exist to keep out.
 */
const SKELETON_SIDER_WIDTH = 72;
const SKELETON_TITLEBAR_HEIGHT = 'var(--titlebar-height)';

/**
 * The placeholder block style.
 *
 * `--bg-4` reads as a filled shape on the `--bg-1` backdrop (the lighter
 * `--bg-3` was nearly invisible), and the shimmer says "loading" rather than
 * "empty". The keyframes are declared once, by the first block that mounts.
 */
const PLACEHOLDER = 'boot-skeleton-placeholder';

const SKELETON_KEYFRAMES_ID = 'boot-skeleton-keyframes';

function useSkeletonStyles(): void {
  React.useEffect(() => {
    if (document.getElementById(SKELETON_KEYFRAMES_ID)) return;
    const style = document.createElement('style');
    style.id = SKELETON_KEYFRAMES_ID;
    style.textContent = `
      @keyframes boot-skeleton-shimmer {
        0% { opacity: 1; }
        50% { opacity: 0.45; }
        100% { opacity: 1; }
      }
      .${PLACEHOLDER} {
        background: var(--bg-4);
        animation: boot-skeleton-shimmer 1.6s ease-in-out infinite;
      }
    `;
    document.head.appendChild(style);
  }, []);
}

/**
 * Full-screen, benign "backend is still starting" view. Shown while the backend
 * process is alive but not yet ready (reason `backend_startup_pending_slow`).
 *
 * This is intentionally NOT an error modal: it carries no report / download /
 * restart buttons and no reinstall / antivirus / missing-resource copy — the
 * backend binary exists and was observed listening, so such guidance would be
 * misleading. The top-level gate unmounts this view as soon as the backend
 * becomes ready (switching to the App) or the process exits (switching to the
 * honest-failure view). System-level quit (window close, tray, Cmd+Q) stays
 * available at the OS/main-process layer, so no in-view exit control is needed.
 */
const BackendStartingView: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div
      className='min-h-screen bg-bg-1 flex flex-col items-center justify-center gap-16px'
      data-testid='backend-starting-view'
    >
      <Spin size={28} />
      <div className='text-center px-24px max-w-480px'>
        <Typography.Title heading={5} className='mb-8px text-t-1'>
          {t('common.backendStartup.pendingSlow.title')}
        </Typography.Title>
        <Typography.Paragraph className='mb-0 text-t-secondary' data-testid='backend-starting-description'>
          {t('common.backendStartup.pendingSlow.description')}
        </Typography.Paragraph>
      </div>
    </div>
  );
};

/**
 * The boot skeleton: the app's own shape, empty.
 *
 * The window is created as soon as the app is up, but the backend needs
 * several more seconds before it can serve. Without this the user watches an
 * empty window and cannot tell a slow start from a hang. Drawing the real
 * layout's regions makes the wait legible and makes the hand-off to the App
 * read as "it loaded" rather than "it restarted".
 *
 * Everything here is decorative: no controls, and the whole tree is
 * `aria-hidden` so assistive technology is not read a layout that does not
 * exist yet.
 */
export const BootSkeleton: React.FC = () => {
  const { t } = useTranslation();
  useSkeletonStyles();

  return (
    <div className='flex flex-col size-full min-h-0 bg-bg-1' data-testid='boot-skeleton' aria-hidden='true'>
      <div
        className='shrink-0 flex items-center border-b border-[var(--border-base)]'
        style={{ height: SKELETON_TITLEBAR_HEIGHT }}
        data-testid='boot-skeleton-titlebar'
      >
        <div className={PLACEHOLDER} style={{ height: 20, width: 120 }} />
      </div>

      <div className='flex flex-1 min-h-0'>
        <div
          className='shrink-0 flex flex-col items-center gap-16px pt-16px border-r border-[var(--border-base)] bg-bg-2'
          style={{ width: SKELETON_SIDER_WIDTH }}
          data-testid='boot-skeleton-sider'
        >
          <div className={PLACEHOLDER} style={{ height: 32, width: 32, borderRadius: 8 }} />
          <div className={PLACEHOLDER} style={{ height: 28, width: 28, borderRadius: 6 }} />
          <div className={PLACEHOLDER} style={{ height: 28, width: 28, borderRadius: 6 }} />
        </div>

        <div className='flex flex-1 flex-col items-center justify-center gap-16px' data-testid='boot-skeleton-content'>
          <div className={PLACEHOLDER} style={{ height: 32, width: 32, borderRadius: '50%' }} />
          <div className='text-13px text-t-tertiary' data-testid='boot-skeleton-status'>
            {t('common.backendStartup.pendingSlow.title')}
          </div>
        </div>
      </div>
    </div>
  );
};

export default BackendStartingView;
