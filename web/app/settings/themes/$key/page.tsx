'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { ThemeDetail } from '@/components/ThemeDetail';
import { useParams } from '@/lib/nav';

function Detail() {
  const { key } = useParams<{ key: string }>();
  return <ThemeDetail themeKey={key} />;
}

function ThemePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Detail />
    </Suspense>
  );
}

export const Route = createFileRoute('/settings/themes/$key/')({ component: ThemePage });
