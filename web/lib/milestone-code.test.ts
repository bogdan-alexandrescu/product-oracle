import { describe, expect, test } from 'vitest';

import { codedName, milestoneName, nameBeside, trackWords } from './milestone-code';
import { goalMilestoneName } from './simple-home';

/*
 * #1960 round 9: a stored milestone name with a number of its own ("M1 Prove it") reads beside its roadmap code without
 * it; a stored name that is only another milestone's code ("M1", roadmap code M3) reads the roadmap code alone.
 */
describe('a stored milestone name beside its roadmap code', () => {
  test('drops a stored own number', () => {
    expect(codedName('M3', 'M1 Prove it')).toBe('M3 Prove it');
    expect(codedName('M3', 'M1 · Prove it')).toBe('M3 Prove it');
    expect(codedName(null, 'M1 Prove it')).toBe('Prove it');
    expect(codedName('M2', 'Beta')).toBe('M2 Beta');
    expect(milestoneName('M1 First release')).toBe('First release');
  });

  test('a name that is only another milestone code reads the roadmap code alone', () => {
    expect(codedName('M3', 'M1')).toBe('M3');
    expect(trackWords({ name: 'M1', roadmap_code: 'M3' })).toBe('M3');
    expect(goalMilestoneName({ code: 'M2', roadmap_code: 'M3', name: 'M1' })).toBe('M3');
    expect(goalMilestoneName({ code: 'M2', roadmap_code: 'M3', name: 'M1 Prove it' })).toBe(
      'M3 · Prove it',
    );
    // Beside a code printed apart (a heading's coloured code), the name part is empty; joined by " · ".
    expect(nameBeside('M3', 'M1')).toBe('');
    expect(nameBeside('M3', 'M1 Prove it')).toBe('Prove it');
    expect(codedName('M3', 'M1 Prove it', ' · ')).toBe('M3 · Prove it');
    expect(codedName('M3', 'M1', ' · ')).toBe('M3');
    // With no code at all it keeps what is stored.
    expect(codedName(null, 'M1')).toBe('M1');
  });
});
