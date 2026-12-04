'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';

import { WebhooksSettings } from './WebhooksSettings';

function WebhooksPage() {
  return (
    <Suspense fallback={<PageSkeleton bare />}>
      <WebhooksSettings />
    </Suspense>
  );
}

export const Route = createFileRoute('/settings/webhooks/')({ component: WebhooksPage });
