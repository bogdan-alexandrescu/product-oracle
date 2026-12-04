'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { OnePager } from './_one-pager';

function Doc() {
  const { doc } = useParams<{ doc: string }>();
  return <OnePager slug={doc} />;
}

function OnePagerPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Doc />
    </Suspense>
  );
}

export const Route = createFileRoute('/simple/one-pagers/$doc/')({ component: OnePagerPage });
