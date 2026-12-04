import { ADMIN, login, signOut } from './helpers';
import { expect, test } from './test';

/*
 * #1936 (prio-twin-propose under load): the owner's tab read the mock's data after a second tab
 * signed out and saved it just after that tab signed in as someone else (its localStorage lagged
 * the other tab's write), so the second tab's sign-in was lost and it landed on Sign in. The
 * owner's tab writes back what it read, as its late save did; the second tab stays signed in.
 */
const KEY = 'po-mock-db-v2';

test("another tab's late save keeps this tab signed in", async ({ page, context }) => {
  await login(page, ADMIN.email);
  const theirs = await context.newPage();
  await theirs.goto('/home');
  await signOut(theirs);
  const read = await page.evaluate((k) => localStorage.getItem(k)!, KEY);
  await login(theirs, 'commenter@example.com');
  // Their tab settles first, so none of its own saves lands after the owner's.
  await theirs.goto('/simple/priorities');
  await expect(theirs.getByTestId('prio-row').first()).toBeVisible();
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, read] as const);
  await theirs.reload();
  await expect(theirs.getByTestId('prio-row').first()).toBeVisible();
  await expect(theirs).toHaveURL(/\/simple\/priorities$/);
  // The owner's own tab is still the owner's.
  await page.goto('/simple/priorities');
  await expect(page.getByTestId('simple-priorities')).toBeVisible();
});
