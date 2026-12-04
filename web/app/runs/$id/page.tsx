'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { RunDetail } from '../_run-detail';

function Detail() {
  const { id } = useParams<{ id: string }>();
  return <RunDetail id={id} />;
}

function RunPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/runs/$id/')({ component: RunPage });
