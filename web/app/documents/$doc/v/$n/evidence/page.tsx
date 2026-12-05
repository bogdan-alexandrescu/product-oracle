'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { VersionView } from '@/components/VersionView';
import { useParams } from '@/lib/nav';

/** A PRD version's Evidence tab (v2 screen 3: the evidence inspector). */
function Evidence() {
  const { doc, n } = useParams<{ doc: string; n: string }>();
  return <VersionView key={`${doc}/${n}/evidence`} doc={doc} n={Number(n)} pane="evidence" />;
}

function VersionEvidencePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Evidence />
    </Suspense>
  );
}

export const Route = createFileRoute('/documents/$doc/v/$n/evidence/')({
  component: VersionEvidencePage,
});
