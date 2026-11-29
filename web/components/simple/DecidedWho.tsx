import { PersonLabel } from '@/components/PersonLabel';
import type { Schemas } from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';
import { Link } from '@/lib/nav';

/**
 * walkc-roadmap-tasks: who took a decision (#1763: a PersonLabel, the email beside the name),
 * when, and (taken in a meeting) a link to its minutes.
 */
export function DecidedWho({ d }: { d: Schemas['SimpleDecidedRef'] }) {
  if (!d.decided_by && !d.decided_at && !d.minutes_url) return null;
  return (
    <span className="block text-sm text-text2" data-testid="decided-who">
      {d.decided_by ? (
        <>
          Decided by <PersonLabel email={d.decided_by.email} name={d.decided_by.name} />
        </>
      ) : (
        'Decided'
      )}
      {d.decided_at ? ` · ${formatDateTime(d.decided_at)}` : ''}
      {d.minutes_url && (
        <>
          {' · '}
          <Link
            href={d.minutes_url}
            className="text-accent-ink hover:underline"
            data-testid="decided-minutes"
          >
            Minutes{d.meeting ? ` of ${d.meeting.title}` : ''}
          </Link>
        </>
      )}
    </span>
  );
}
