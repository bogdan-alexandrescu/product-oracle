'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { PublicCheck } from '@/components/share/PublicCheck';
import { useParams } from '@/lib/nav';

function Check() {
  const { doc } = useParams<{ doc: string }>();
  return <PublicCheck doc={doc} />;
}

/** O5: the Public check, the review list beside the exact page a link holder sees. */
function PublicCheckPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Check />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/public/')({ component: PublicCheckPage });
