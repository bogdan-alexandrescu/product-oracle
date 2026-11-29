import { describe, expect, it } from 'vitest';

import { contract } from '@/lib/ownTreeOnly';

import { displayName } from './names';

type Case = { case: string; email: string; name: string | null; label: string };

/** #1763: the web's name rule follows the API's (members/names.py) by one shared table of cases. */
describe('displayName', () => {
  const cases = contract('api-person-name-cases') as Case[];
  it.each(cases.map((c) => [c.case, c] as const))('%s', (_, c) => {
    expect(displayName(c.email, c.name)).toBe(c.label);
  });
});
