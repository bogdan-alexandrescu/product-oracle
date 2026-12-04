'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { CompositionView } from './_view';

function Composition() {
  const { doc } = useParams<{ doc: string }>();
  return <CompositionView key={doc} doc={doc} />;
}

function CompositionPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Composition />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/composition/')({
  component: CompositionPage,
});
