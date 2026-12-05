'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { TemplateDetail } from '@/components/TemplateDetail';
import { useParams } from '@/lib/nav';

function Detail() {
  const { key } = useParams<{ key: string }>();
  return <TemplateDetail templateKey={key} />;
}

function TemplatePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/settings/templates/$key/')({ component: TemplatePage });
