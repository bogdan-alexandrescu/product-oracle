'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton, PageTabsProvider } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { InterviewDetail } from './_detail';

function Detail() {
  const { id } = useParams<{ id: string }>();
  // qa-work-44: one way back, "← Interviews": the Requests tabs are not drawn under the interview's name.
  return (
    <PageTabsProvider tabs={null}>
      <InterviewDetail id={id} />
    </PageTabsProvider>
  );
}

/** A customer interview (C3): its approved questions, transcript, snapshot and requests. */
function InterviewPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/requests/interviews/$id/')({ component: InterviewPage });
