// Shared pieces of the two seminar functions: the caller's address for the write limit, refusals from the database,
// reading ATProto records, and the calendar step.
import type { PostgrestError } from 'npm:@supabase/supabase-js@2.117.2';
import { reply } from './library.ts';

export const SEMINARS_URL = 'https://mira.science/seminars/';
export const EVENT = 'community.lexicon.calendar.event';
export const RSVP = 'community.lexicon.calendar.rsvp';
export const GOING = 'community.lexicon.calendar.rsvp#going';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const GENERIC = 'Something went wrong. Try again in a minute.';

export const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// The caller's network address, as the extensions page reads it: Cloudflare's cf-connecting-ip when present (a caller
// cannot set it), otherwise the first address in x-forwarded-for. The database keeps only a salted hash of it.
export function callerAddress(req: Request): string {
  const cf = (req.headers.get('cf-connecting-ip') ?? '').trim();
  if (cf) return cf;
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
}

// A refusal raised by a seminar function (code P0001) is written for people and is shown as it is; anything else is not.
export function refusal(req: Request, error: PostgrestError | null): Response {
  if (error?.code === 'P0001' && error.message) return reply(req, 400, { error: error.message });
  console.error('database error', error);
  return reply(req, 500, { error: GENERIC });
}

// ATProto -------------------------------------------------------------------------------------------------------------
// The functions read public records only: a DID document, then one record from the account's own repository. Every
// address comes from the person's DID, so each request is checked first: https only, a host name (not an IP address or
// a local name), five seconds at most, no redirects, and at most 256 KB. SEMINAR_ATPROTO_DEV=1 lets the local checks
// reach a development PDS and PLC directory on http://localhost; it is never set on the live project.

const DEV = Deno.env.get('SEMINAR_ATPROTO_DEV') === '1';
const PLC_URL = (Deno.env.get('ATPROTO_PLC_URL') ?? 'https://plc.directory').replace(/\/+$/, '');

export const DID_RE = /^did:(plc:[a-z2-7]{24}|web:[A-Za-z0-9.-]{1,253}(%3[Aa][0-9]{1,5})?)$/;
export const HANDLE_RE = /^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const AT_URI_RE = /^at:\/\/(did:(?:plc|web):[A-Za-z0-9._:%-]{1,200})\/([a-zA-Z0-9.-]{1,317})\/([A-Za-z0-9._~:-]{1,512})$/;

export class AtprotoError extends Error {}

export function parseAtUri(uri: string): { did: string; collection: string; rkey: string } | null {
  const m = AT_URI_RE.exec(uri);
  return m && uri.length <= 1000 ? { did: m[1], collection: m[2], rkey: m[3] } : null;
}

function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AtprotoError('The account’s server address is not valid.');
  }
  const host = url.hostname.toLowerCase();
  const local = host === 'localhost' || host.endsWith('.localhost');
  if (DEV && local && (url.protocol === 'http:' || url.protocol === 'https:')) return url;
  const ipLiteral = /^[0-9.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  if (url.protocol !== 'https:' || ipLiteral || local || !host.includes('.') || /\.(local|internal|lan|home|arpa)$/.test(host) || url.username || url.password) {
    throw new AtprotoError('The account’s server address is not allowed.');
  }
  return url;
}

async function getJson(raw: string): Promise<any> {
  const url = checkUrl(raw);
  let res: Response;
  try {
    res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
  } catch {
    throw new AtprotoError('The account’s server did not answer.');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new AtprotoError(res.status === 400 || res.status === 404 ? 'not-found' : 'The account’s server did not answer.');
  }
  const reader = res.body?.getReader();
  if (!reader) throw new AtprotoError('The account’s server sent an empty answer.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 256 * 1024) {
      await reader.cancel();
      throw new AtprotoError('The account’s server sent too much.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AtprotoError('The account’s server sent something unreadable.');
  }
}

// The account's PDS and the handle its DID document names (null when it names none).
export async function resolveDid(did: string): Promise<{ pds: string; handle: string | null }> {
  if (!DID_RE.test(did)) throw new AtprotoError('That is not an ATProto account.');
  const docUrl = did.startsWith('did:plc:')
    ? `${PLC_URL}/${did}`
    : `https://${decodeURIComponent(did.slice('did:web:'.length))}/.well-known/did.json`;
  const doc = await getJson(docUrl).catch((e) => {
    throw e instanceof AtprotoError && e.message === 'not-found' ? new AtprotoError('That account could not be found.') : e;
  });
  if (!doc || doc.id !== did) throw new AtprotoError('That account could not be found.');
  const service = Array.isArray(doc.service)
    ? doc.service.find((s: any) => (s?.id === '#atproto_pds' || s?.id === `${did}#atproto_pds`) && s?.type === 'AtprotoPersonalDataServer')
    : null;
  if (!service || typeof service.serviceEndpoint !== 'string') throw new AtprotoError('That account has no server.');
  const pds = checkUrl(service.serviceEndpoint).origin;
  const aka = Array.isArray(doc.alsoKnownAs) ? doc.alsoKnownAs.find((a: unknown) => typeof a === 'string' && a.startsWith('at://')) : null;
  const handle = aka && HANDLE_RE.test(aka.slice(5)) ? aka.slice(5).toLowerCase() : null;
  return { pds, handle };
}

// One record from the account's own repository, or null when it is not there.
export async function getRecord(pds: string, did: string, collection: string, rkey: string): Promise<{ uri: string; cid: string; value: any } | null> {
  const q = new URLSearchParams({ repo: did, collection, rkey });
  try {
    const r = await getJson(`${pds}/xrpc/com.atproto.repo.getRecord?${q}`);
    if (!r || typeof r.uri !== 'string' || typeof r.cid !== 'string' || !r.value || typeof r.value !== 'object') {
      throw new AtprotoError('The account’s server sent something unreadable.');
    }
    return r;
  } catch (e) {
    if (e instanceof AtprotoError && e.message === 'not-found') return null;
    throw e;
  }
}

// The calendar step ---------------------------------------------------------------------------------------------------
// Build package 3 connects Google Calendar: each session gets one event on the host account with its Meet link, and each
// registration adds the person's email as a guest. Until then SEMINAR_CALENDAR is unset or "off" and nothing here runs;
// admins add registrants to the invite by hand. "stub" is for local checks only: it calls no one and makes up an event
// id and a Meet link on example.test.

export type CalendarMode = 'off' | 'stub' | 'google';

export function calendarMode(): CalendarMode {
  const v = (Deno.env.get('SEMINAR_CALENDAR') ?? 'off').trim().toLowerCase();
  return v === 'stub' || v === 'google' ? v : 'off';
}

export interface CalendarSession {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
}

export async function createCalendarEvent(s: CalendarSession): Promise<{ eventId: string; meetLink: string }> {
  if (calendarMode() === 'stub') {
    const code = crypto.randomUUID().slice(0, 8);
    console.log('calendar stub: create event', s.id, s.starts_at);
    return { eventId: `stub-${code}`, meetLink: `https://meet.example.test/${code}` };
  }
  throw new Error('The Google Calendar step is not built yet.');
}

export async function updateCalendarEvent(eventId: string, s: CalendarSession): Promise<void> {
  if (calendarMode() === 'stub') {
    console.log('calendar stub: update event', eventId, s.starts_at);
    return;
  }
  throw new Error('The Google Calendar step is not built yet.');
}

export async function addCalendarGuest(eventId: string, email: string): Promise<void> {
  if (calendarMode() === 'stub') {
    console.log('calendar stub: add guest to', eventId);
    return;
  }
  throw new Error('The Google Calendar step is not built yet.');
}
