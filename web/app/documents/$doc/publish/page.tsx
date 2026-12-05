'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { PublishView } from '@/components/PublishView';
import { useParams } from '@/lib/nav';

function Publish() {
  const { doc } = useParams<{ doc: string }>();
  return <PublishView key={doc} doc={doc} />;
}

function PublishPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Publish />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/publish/')({ component: PublishPage });
