/**
 * The one name rule for people (api/oracle/members/names.py): a member's own name when set
 * (A5); without one, "first.last@example.com" reads "First Last" (#1763: cases in
 * docs/contracts/api-person-name-cases.json). The mock API names people
 * with it as the API does; screens read names from GET /v1/people.
 */
export function displayName(email: string, name?: string | null): string {
  if (name?.trim()) return name.trim();
  // #1763, the same steps as names.py: drop the "+" tag, split on . _ -, drop digits.
  const words = email
    .split('@')[0]
    .split('+')[0]
    .split(/[._-]+/)
    .map((w) => w.replace(/[0-9]+/g, ''))
    .filter(Boolean);
  if (!words.some((w) => w.length > 1)) return email;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * A person as one line of text (#1763): "Ana Example (ana@example.com)"; the email alone when
 * it is also the name. For text-only places: picker options, titles and exports.
 */
export function personLabel(email: string | null | undefined, name?: string | null): string {
  if (!email) return name?.trim() || '';
  const shown = displayName(email, name);
  return shown === email ? email : `${shown} (${email})`;
}
