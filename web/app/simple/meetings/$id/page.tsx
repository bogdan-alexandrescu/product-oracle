'use client';

import { createFileRoute } from '@tanstack/react-router';
import { Suspense } from 'react';

import { PageSkeleton } from '@/components/ds';
import { notFound, useParams } from '@/lib/nav';
import { SIMPLE_MODE } from '@/lib/simple-mode';

import { MeetingScreen } from './_meeting';

function Body() {
  const { id } = useParams<{ id: string }>();
  return <MeetingScreen id={id} />;
}

/** Simple S8 (#723): one review meeting, full screen; once ended, its minutes. */
function SimpleMeeting() {
  if (!SIMPLE_MODE) notFound();
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Body />
    </Suspense>
  );
}

export const Route = createFileRoute('/simple/meetings/$id/')({ component: SimpleMeeting });
