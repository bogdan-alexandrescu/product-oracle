'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { OccurrenceDetail } from '../_components/OccurrenceDetail';

function Detail() {
  const { occurrence } = useParams<{ occurrence: string }>();
  return <OccurrenceDetail id={occurrence} />;
}

/** One ritual occurrence, inside the Company shell with the Rituals tab selected. */
function OccurrencePage() {
  return (
    <Suspense fallback={<PageSkeleton bare />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/company/rituals/$occurrence/')({
  component: OccurrencePage,
});
