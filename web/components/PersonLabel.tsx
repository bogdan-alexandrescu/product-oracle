import { displayName } from '@/lib/names';

/**
 * A person, everywhere one is shown (#1763): the name, then the email in smaller muted text,
 * in brackets, selectable to copy; on a narrow width the email wraps under the name. A
 * person with no name reads by the one name rule (lib/names.ts); when that leaves the email,
 * it shows once. `compact` keeps the name alone with the email in its tooltip. Without an
 * email (a read that carries only a name) the name shows alone. The email is data, not
 * prose: it is marked [data-user-content] for the prose guard.
 */
export function PersonLabel({
  email,
  name,
  compact = false,
  className,
}: {
  email?: string | null;
  name?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const shown = email ? displayName(email, name) : name?.trim() || '';
  const emailToo = !!email && shown !== email;
  if (compact || !emailToo)
    return (
      <span data-person-label className={className} title={emailToo ? email : undefined}>
        {shown}
      </span>
    );
  return (
    <span data-person-label className={className}>
      {shown}{' '}
      <span
        data-person-email
        data-user-content
        className="inline-block max-w-full select-text text-xs text-text-faint [overflow-wrap:anywhere]"
      >
        ({email})
      </span>
    </span>
  );
}

/** People one after another, each a PersonLabel, with a comma between them. */
export function PersonList({
  people,
}: {
  people: readonly { email?: string | null; name?: string | null }[];
}) {
  return (
    <>
      {people.map((p, i) => (
        <span key={`${p.email ?? p.name}-${i}`}>
          {i > 0 && ', '}
          <PersonLabel email={p.email} name={p.name} />
        </span>
      ))}
    </>
  );
}
