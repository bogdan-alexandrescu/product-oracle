'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { DocumentOverview } from '@/components/DocumentOverview';
import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

function Overview() {
  const { doc } = useParams<{ doc: string }>();
  return <DocumentOverview doc={doc} />;
}

function DocumentPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/')({ component: DocumentPage });
