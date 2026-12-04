import createClient from 'openapi-fetch';

import { mockFetch } from './mock/server';
import { sharedReads } from './shared-reads';

import type { components, paths } from './schema';

/**
 * Mock mode (VITE_API_MOCKS=1, from .env.mock: `vite build --mode mock`) swaps the transport for
 * an in-browser fake of the API backed by fixtures; every call site stays the same.
 */
export const MOCK_MODE = process.env.VITE_API_MOCKS === '1';

// Specs act as Oracle's ticker through this from the page's first frame (#1581: a page can
// load with no mock call made yet); the production build drops it with the mock.
if (MOCK_MODE) (globalThis as { __poMockFetch?: typeof mockFetch }).__poMockFetch = mockFetch;

// Same-origin: nginx (vite.config.mts in dev) proxies /v1/* to the API, so the session cookie
// set by POST /v1/auth/login is sent on every call. Reads of the same URL are shared
// (./shared-reads, simple-call-budget).
export const api = createClient<paths>({
  baseUrl: '',
  fetch: sharedReads(MOCK_MODE ? mockFetch : (req) => globalThis.fetch(req)),
});

export type Schemas = components['schemas'];
export type Me = Schemas['Me'];
export type DocumentSummary = Schemas['DocumentSummary'];
export type DocumentOut = Schemas['DocumentOut'];
export type VersionOut = Schemas['VersionOut'];
export type VersionSummary = Schemas['VersionSummary'];
export type VersionSource = Schemas['VersionSource'];
export type SectionOut = Schemas['SectionOut'];
export type CitationOut = Schemas['CitationOut'];
export type DateMarkOut = Schemas['DateMarkOut'];
export type CommentOut = Schemas['CommentOut'];
export type FeedbackItem = Schemas['FeedbackItemOut'];
export type Verdict = Schemas['SectionReviewIn']['verdict'];
export type FeedbackStatus = FeedbackItem['status'];
export type DiffOut = Schemas['DiffOut'];
export type SectionDiff = Schemas['SectionDiff'];
export type Member = Schemas['MemberOut'];
// Account management: every credential by kind (Settings > API tokens) and My account.
export type ApiToken = Schemas['ApiTokenOut'];
export type TokenKind = NonNullable<ApiToken['kind']>;
export type MyAccount = Schemas['MyAccountOut'];
export type McpClient = Schemas['McpClientOut'];

// Brief, full and present (O1f).
export type DeckOut = Schemas['DeckOut'];
export type SlideOut = Schemas['SlideOut'];
export type ExpandOut = Schemas['ExpandOut'];

// Built-in model jobs (/v1/.../llm-jobs, suggestions, reports).
export type LlmJob = Schemas['LlmJobOut'];
export type LlmJobKind = LlmJob['kind'];
export type JobSettings = Schemas['JobSettings'];
export type Suggestion = Schemas['SuggestionOut'];
export type VersionReports = Schemas['VersionReports'];
export type RefinementPreview = Schemas['RefinementPreview'];
export type Invite = Schemas['InviteOut'];

// Baseline graph (/v1/baseline/...).
export type EntityOut = Schemas['EntityOut'];
export type EntityDetail = Schemas['EntityDetail'];
export type EntityType = EntityOut['type'];
export type NodeStatus = EntityOut['status'];
export type EdgeOut = Schemas['EdgeOut'];
export type EdgeType = EdgeOut['type'];
export type GraphOut = Schemas['GraphOut'];
export type EvidenceOut = Schemas['EvidenceOut'];
export type LinkPreviewOut = Schemas['LinkPreviewOut'];
export type TraceReport = Schemas['TraceReport'];
export type TraceFeature = Schemas['TraceFeature'];
export type TraceGoal = Schemas['TraceGoal'];
export type ConflictOut = Schemas['ConflictOut'];
export type ProposalOut = Schemas['ProposalOut'];
export type EntityPatch = Schemas['EntityPatch'];
export type EntityWriteOut = Schemas['EntityWriteOut'];

/** A failed API call, carrying the HTTP status so pages can react (401 → login). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The API's machine-readable code, when the error body has one ("source_changed"). */
    readonly code?: string,
    /** Seconds to wait before trying again, from a 429's Retry-After. */
    readonly retryAfter?: number,
    /** vqa-one-pager (e): a refused draft's fixes, one per problem that has one (ImportProblem.fix). */
    readonly fixes: ImportFix[] = [],
  ) {
    super(message);
  }
}

export type ImportFix = {
  action: 'add_date_source';
  prd_document_id?: string | null;
  days?: string[];
};

/** A refused draft's fixes ({detail, errors: [{fix}]}, the API's ImportErrorResponse). */
function importFixes(error: unknown): ImportFix[] {
  const errors =
    error && typeof error === 'object' && 'errors' in error && Array.isArray(error.errors)
      ? error.errors
      : [];
  return errors
    .map((p: { fix?: ImportFix | null }) => p?.fix)
    .filter((f): f is ImportFix => !!f && f.action === 'add_date_source');
}

/** Where a fix is made: Plan › Dates for the PRD, filtered to the days that need a date source. */
export function fixHref(fix: ImportFix): string {
  const q = new URLSearchParams();
  if (fix.prd_document_id) q.set('prd', fix.prd_document_id);
  if (fix.days?.length) q.set('dates', fix.days.join(','));
  const query = q.toString();
  return query ? `/plan/dates?${query}` : '/plan/dates';
}

/** Retry-After in seconds (as seconds or an HTTP date); undefined when absent or unreadable. */
function retryAfter(response: Response): number | undefined {
  const value = response.headers.get('Retry-After');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, (at - Date.now()) / 1000);
}

type Result<T> = { data?: T; error?: unknown; response: Response };

/** outcomes-edit: FastAPI's 422 list says a model's own refusal as a value error ("Value error,
 * a decrease prediction must be below its baseline"): its words, as a sentence; null for none. */
function valueError(detail: unknown): string | null {
  const said = Array.isArray(detail)
    ? detail.find(
        (e) => e && typeof e === 'object' && e.type === 'value_error' && typeof e.msg === 'string',
      )?.msg
    : undefined;
  const text = typeof said === 'string' ? said.replace(/^Value error, /, '').trim() : '';
  if (!text) return null;
  return `${text[0].toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;
}

/** Returns the data of an openapi-fetch result or throws an ApiError. */
export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const { data, error, response } = await call;
  if (response.ok) return data as T;
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
    throw new ApiError(
      response.status,
      describeStatus(response.status, message, true),
      error.code,
      retryAfter(response),
    );
  }
  // A structured refusal ({detail: {code, message}}, e.g. D8 "review_changed") keeps its code.
  const inner = error && typeof error === 'object' && 'detail' in error ? error.detail : null;
  if (inner && typeof inner === 'object' && 'code' in inner && typeof inner.code === 'string') {
    const message = 'message' in inner && typeof inner.message === 'string' ? inner.message : '';
    throw new ApiError(response.status, describeStatus(response.status, message, true), inner.code);
  }
  // {detail: {message, …}} without a code (e.g. S8's 409 "has its meeting already") says its message.
  const said =
    inner && typeof inner === 'object' && 'message' in inner && typeof inner.message === 'string'
      ? inner.message
      : null;
  const detail =
    error && typeof error === 'object' && 'detail' in error && typeof error.detail === 'string'
      ? error.detail
      : (said ?? valueError(inner) ?? '');
  throw new ApiError(
    response.status,
    describeStatus(response.status, detail),
    undefined,
    retryAfter(response),
    importFixes(error),
  );
}

/** Who holds each role or a higher one, in the API's role ladder (viewer < commenter < approver < owner). */
const ROLE_HOLDERS: Record<string, string> = {
  viewer: 'members',
  commenter: 'commenters, approvers and owners',
  approver: 'approvers and owners',
  owner: 'owners',
};

/** A 403's "Requires the approver role" as "Only approvers and owners can do this."; null for any other refusal. */
export function roleRefusal(message: string): string | null {
  const role = /^Requires the (\w+) role/.exec(message)?.[1];
  const who = role ? ROLE_HOLDERS[role] : undefined;
  // The lead's clause widens the role right before it ("Requires the approver role or the engineering lead").
  const lead =
    /^Requires the (engineering lead or an owner|\w+ role or the engineering lead)\b/.test(message);
  if (!who && !lead) return null;
  const only = who
    ? `Only ${lead ? `${who.replace(' and ', ', ')} and the engineering lead` : who} can do this.`
    : 'Only owners and the engineering lead can do this.';
  // What the API says after the refusal ("…: commenters suggest a change instead") stays.
  const rest = /^[^:]*: (.+)$/.exec(message)?.[1];
  return rest ? `${only} ${asSentence(rest) ?? ''}`.trim() : only;
}

/** The API's message as a person reads it (its own words), or null when it reads as a code. */
export function asSentence(message: string | null | undefined): string | null {
  // A field's name before its problem ("project_id: give the PostHog project id", "body.title: …")
  // is left out; a host ("posthog.com: …") is not a field's name and stays.
  const text =
    message
      ?.trim()
      .replace(
        /^(?![a-z0-9-]+\.(?:com|io|net|org|dev|app|ai|co)\b)[a-z]+[_.][a-z0-9_.]*: (?=\S)/,
        '',
      ) ?? '';
  // One plain word ("Forbidden") still reads; a code ("source_changed") does not.
  if (/^[A-Z][a-z]+$/.test(text)) return `${text}.`;
  if (!/\s/.test(text) || /[{}]/.test(text)) return null;
  // A field's name in brackets inside the sentence ("(basis_ids)") is left out too.
  return text.replace(/ \([a-z]+_[a-z0-9_]*\)/g, '');
}

export const SOMETHING_WENT_WRONG = 'Something went wrong. Try again.';

/** What a failed call says to a person: never its status, never a code. */
function describeStatus(status: number, detail: string, coded = false): string {
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) {
    const refusal = roleRefusal(detail);
    if (refusal) return refusal;
  }
  // A coded refusal's message is the API's own words for a person; only a missing one is filled in.
  if (coded && detail.trim()) return detail;
  if (status === 404) return detail || 'Not found.';
  if (status === 501) return 'This part of the API is not implemented yet.';
  return asSentence(detail) ?? SOMETHING_WENT_WRONG;
}
