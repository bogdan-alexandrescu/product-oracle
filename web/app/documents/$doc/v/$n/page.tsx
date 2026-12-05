'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { VersionView } from '@/components/VersionView';
import { useParams } from '@/lib/nav';

function Version() {
  const { doc, n } = useParams<{ doc: string; n: string }>();
  return <VersionView key={`${doc}/${n}`} doc={doc} n={Number(n)} />;
}

function VersionPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Version />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/v/$n/')({ component: VersionPage });
