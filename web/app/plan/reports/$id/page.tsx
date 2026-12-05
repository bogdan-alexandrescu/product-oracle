'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { useParams } from '@/lib/nav';

import { ReportDetail } from '../_report';

function Detail() {
  const { id } = useParams<{ id: string }>();
  return <ReportDetail id={id} />;
}

function ReportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/plan/reports/$id/')({ component: ReportPage });
