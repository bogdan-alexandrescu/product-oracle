'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { BriefDetail } from '../_brief-detail';

function Detail() {
  const { id } = useParams<{ id: string }>();
  return <BriefDetail id={id} />;
}

function BriefPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/briefs/$id/')({ component: BriefPage });
