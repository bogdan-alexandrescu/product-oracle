'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';

import { NotificationsSettings } from './NotificationsSettings';

function NotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton bare />}>
      <NotificationsSettings />
    </Suspense>
  );
}

export const Route = createFileRoute('/settings/notifications/')({ component: NotificationsPage });
