// Shared pieces of the two seminar functions: the caller's address for the write limit, refusals from the database,
// reading ATProto identities and records, checking proof that a caller controls an ATProto account, and the calendar
// step.
import type { PostgrestError } from 'npm:@supabase/supabase-js@2.117.2';
import { formatDidVerificationMethod, verifySignature } from 'npm:@atproto/crypto@0.5.8';
import { reply } from './library.ts';

export const SEMINARS_URL = 'https://mira.science/seminars/';
export const EVENT = 'community.lexicon.calendar.event';
export const RSVP = 'community.lexicon.calendar.rsvp';
export const GOING = 'community.lexicon.calendar.rsvp#going';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const GENERIC = 'Something went wrong. Try again in a minute.';

// Proof that a visitor controls an ATProto account: a service-auth token that their own server signs with the
// account's key (com.atproto.server.getServiceAuth), addressed to this audience and this method. The audience is only
// compared here; no server looks it up, so it needs no DID document of its own.
export const SERVICE_AUD = 'did:web:mira.science#mira_seminars';
export const REGISTER_LXM = 'science.mira.seminars.register';
const TOKEN_MAX_SECONDS = 300;

export const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// The caller's network address, for the write limits: Cloudflare's cf-connecting-ip, which Cloudflare sets in front of
// Supabase and a caller cannot. x-forwarded-for is never read: a caller can put any address at its start (Supabase
// discussion 34647). Without cf-connecting-ip every caller would share one count, so a deployment checks that it arrives.
// The database keeps only a salted hash of the address.
export function callerAddress(req: Request): string {
  return (req.headers.get('cf-connecting-ip') ?? '').trim();
}


// A refusal raised by a seminar function (code P0001) is written for people and is shown as it is; anything else is not.
export function refusal(req: Request, error: PostgrestError | null): Response {
  if (error?.code === 'P0001' && error.message) return reply(req, 400, { error: error.message });
  console.error('database error', error);
  return reply(req, 500, { error: GENERIC });
}

// The DID that publishes the seminar's event records (MIRA's ATProto account), or null while it is not set. Publishing
// is refused while it is null.
export function publisherDid(): string | null {
  const v = (Deno.env.get('SEMINAR_ATPROTO_DID') ?? '').trim();
  return v || null;
}

// Addresses -------------------------------------------------------------------------------------------------------------
// The functions read public data only: a DID document, a handle's record, and one record from an account's repository.
// Each address comes from what a visitor sent, so every one is checked before it is fetched: https on port 443, a host
// name (not an IP address or a local name), and a name whose every address is public (not private, loopback,
// link-local, unique-local, or reserved). Each request has five seconds, no redirects, and at most 256 KB. Every
// failure gives the same message, so the answers say nothing about the network behind them. SEMINAR_ATPROTO_DEV=1 lets
// the local checks reach a development PDS and PLC directory on http://localhost; it is never set on the live project.

const DEV = Deno.env.get('SEMINAR_ATPROTO_DEV') === '1';
const PLC_URL = (Deno.env.get('ATPROTO_PLC_URL') ?? 'https://plc.directory').replace(/\/+$/, '');
const DEV_HANDLE_RESOLVER = (Deno.env.get('ATPROTO_HANDLE_RESOLVER') ?? '').replace(/\/+$/, '');
export const UNREACHABLE = 'The account’s server could not be reached.';

export const DID_RE = /^did:(plc:[a-z2-7]{24}|web:[A-Za-z0-9.-]{1,253}(%3[Aa][0-9]{1,5})?)$/;
export const HANDLE_RE = /^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const AT_URI_RE = /^at:\/\/(did:(?:plc|web):[A-Za-z0-9._:%-]{1,200})\/([a-zA-Z0-9.-]{1,317})\/([A-Za-z0-9._~:-]{1,512})$/;

export class AtprotoError extends Error {}

export function parseAtUri(uri: string): { did: string; collection: string; rkey: string } | null {
  const m = AT_URI_RE.exec(uri);
  return m && uri.length <= 1000 ? { did: m[1], collection: m[2], rkey: m[3] } : null;
}

function v4Parts(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
}
function v4IsPublic(p: number[]): boolean {
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;           // this network, private, loopback, multicast, reserved
  if (a === 100 && b >= 64 && b <= 127) return false;                         // shared address space (carrier NAT)
  if (a === 169 && b === 254) return false;                                    // link-local
  if (a === 172 && b >= 16 && b <= 31) return false;                           // private
  if (a === 192 && b === 168) return false;                                    // private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;              // protocol assignments, documentation
  if (a === 198 && (b === 18 || b === 19)) return false;                       // benchmarking
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false;  // documentation
  return true;
}
function v6Words(ip: string): number[] | null {
  let s = ip.toLowerCase();
  if (s.includes('%')) return null;
  let tail: number[] = [];
  const v4 = /:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (v4) {
    const p = v4Parts(v4[1]);
    if (!p) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = s.slice(0, s.length - v4[1].length);
    if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (h: string) => (h ? h.split(':').map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN)) : []);
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const want = 8 - tail.length;
  let words: number[];
  if (halves.length === 2) {
    const fill = want - head.length - rest.length;
    if (fill < 0) return null;
    words = [...head, ...new Array(fill).fill(0), ...rest];
  } else words = head;
  words = [...words, ...tail];
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}
// Whether an address is a public one this function may fetch from.
export function ipIsPublic(ip: string): boolean {
  const p4 = v4Parts(ip);
  if (p4) return v4IsPublic(p4);
  const w = v6Words(ip);
  if (!w) return false;
  const embedded = () => [w[6] >> 8, w[6] & 255, w[7] >> 8, w[7] & 255];
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return v4IsPublic(embedded());      // ::ffff:a.b.c.d
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) return v4IsPublic(embedded());  // NAT64
  if ((w[0] & 0xe000) !== 0x2000) return false;   // only global unicast (2000::/3); this rules out ::, ::1, fc00::/7, fe80::/10, ff00::/8
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;  // documentation
  if (w[0] === 0x2001 && w[1] === 0x0000) return false;  // Teredo
  if (w[0] === 0x2002) return false;                      // 6to4, which can carry any IPv4 address
  return true;
}

export type DnsResolver = (host: string, type: 'A' | 'AAAA') => Promise<string[]>;
const systemDns: DnsResolver = (host, type) => Deno.resolveDns(host, type);

// Checks an address before it is fetched, as above. Throws AtprotoError(UNREACHABLE) for every refusal.
export async function guardUrl(raw: string, resolve: DnsResolver = systemDns): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AtprotoError(UNREACHABLE);
  }
  const host = url.hostname.toLowerCase();
  const local = host === 'localhost' || host.endsWith('.localhost');
  if (DEV && local && (url.protocol === 'http:' || url.protocol === 'https:')) return url;
  const ipLiteral = /^[0-9.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  if (url.protocol !== 'https:' || (url.port !== '' && url.port !== '443') || url.username || url.password || ipLiteral ||
      local || !host.includes('.') || /\.(local|internal|lan|home|arpa|test|invalid|example)$/.test(host)) {
    throw new AtprotoError(UNREACHABLE);
  }
  const found: string[] = [];
  for (const type of ['A', 'AAAA'] as const) {
    try {
      found.push(...(await resolve(host, type)));
    } catch {
      // no records of this type
    }
  }
  if (!found.length || !found.every(ipIsPublic)) throw new AtprotoError(UNREACHABLE);
  return url;
}

async function getBody(raw: string, accept: string): Promise<{ status: number; text: string }> {
  const url = await guardUrl(raw);
  let res: Response;
  try {
    res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept } });
  } catch {
    throw new AtprotoError(UNREACHABLE);
  }
  try {
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256 * 1024) {
        await reader.cancel();
        throw new Error('too large');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    return { status: res.status, text: new TextDecoder().decode(bytes) };
  } catch {
    throw new AtprotoError(UNREACHABLE);
  }
}

// A JSON answer, or null when the server says there is nothing there (400 or 404).
async function getJson(raw: string): Promise<any | null> {
  const { status, text } = await getBody(raw, 'application/json');
  if (status === 400 || status === 404) return null;
  if (status < 200 || status > 299) throw new AtprotoError(UNREACHABLE);
  try {
    return JSON.parse(text);
  } catch {
    throw new AtprotoError(UNREACHABLE);
  }
}

// Identities --------------------------------------------------------------------------------------------------------

export interface Identity {
  pds: string;
  handle: string | null;     // the handle the DID document names, not yet checked the other way
  signingKey: string | null; // the account's atproto signing key, as a did:key
}

// The account's PDS, the handle its DID document names, and its signing key.
export async function resolveDid(did: string): Promise<Identity> {
  if (!DID_RE.test(did)) throw new AtprotoError('That is not an ATProto account.');
  const docUrl = did.startsWith('did:plc:')
    ? `${PLC_URL}/${did}`
    : `https://${decodeURIComponent(did.slice('did:web:'.length))}/.well-known/did.json`;
  const doc = await getJson(docUrl);
  if (!doc || doc.id !== did) throw new AtprotoError('That account could not be found.');
  const service = Array.isArray(doc.service)
    ? doc.service.find((s: any) => (s?.id === '#atproto_pds' || s?.id === `${did}#atproto_pds`) && s?.type === 'AtprotoPersonalDataServer')
    : null;
  if (!service || typeof service.serviceEndpoint !== 'string') throw new AtprotoError('That account could not be found.');
  const pds = (await guardUrl(service.serviceEndpoint)).origin;
  const aka = Array.isArray(doc.alsoKnownAs) ? doc.alsoKnownAs.find((a: unknown) => typeof a === 'string' && a.startsWith('at://')) : null;
  const handle = aka && HANDLE_RE.test(aka.slice(5)) ? aka.slice(5).toLowerCase() : null;
  return { pds, handle, signingKey: signingKeyOf(doc, did) };
}

// The account's atproto signing key from its DID document, as a did:key, in any of the three forms DID documents use
// (Multikey, or the two older types); null when there is none.
export function signingKeyOf(doc: any, did: string): string | null {
  const method = Array.isArray(doc?.verificationMethod)
    ? doc.verificationMethod.find((m: any) => (m?.id === '#atproto' || m?.id === `${did}#atproto`) && typeof m?.publicKeyMultibase === 'string'
        && ['Multikey', 'EcdsaSecp256k1VerificationKey2019', 'EcdsaSecp256r1VerificationKey2019'].includes(m?.type))
    : null;
  try {
    return method ? formatDidVerificationMethod(method) : null;
  } catch {
    return null;
  }
}

// The DID a handle points at, or null: in the handle's DNS TXT record (_atproto.<handle>), else at
// https://<handle>/.well-known/atproto-did. The local checks ask the development PDS instead.
export async function resolveHandle(handle: string): Promise<string | null> {
  if (!HANDLE_RE.test(handle)) return null;
  if (DEV && DEV_HANDLE_RESOLVER) {
    const r = await getJson(`${DEV_HANDLE_RESOLVER}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`).catch(() => null);
    return r && typeof r.did === 'string' && DID_RE.test(r.did) ? r.did : null;
  }
  try {
    const records = await Deno.resolveDns(`_atproto.${handle}`, 'TXT');
    const dids = records.map((r) => r.join('')).filter((t) => t.startsWith('did=')).map((t) => t.slice(4));
    if (dids.length === 1 && DID_RE.test(dids[0])) return dids[0];
  } catch {
    // no TXT record; try the well-known address
  }
  try {
    const { status, text } = await getBody(`https://${handle}/.well-known/atproto-did`, 'text/plain');
    const did = text.trim();
    return status === 200 && DID_RE.test(did) ? did : null;
  } catch {
    return null;
  }
}

// The handle to keep with a registration: the one the DID document names, only when it is the handle the visitor
// signed in with and it resolves back to the same DID. Otherwise null.
export async function confirmedHandle(did: string, docHandle: string | null, given: string,
                                      resolve: (h: string) => Promise<string | null> = resolveHandle): Promise<string | null> {
  const g = given.trim().toLowerCase();
  if (!docHandle || docHandle !== g || !HANDLE_RE.test(g)) return null;
  return (await resolve(g)) === did ? g : null;
}

// Proof of control ------------------------------------------------------------------------------------------------------

function b64urlJson(part: string): any {
  try {
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}
function b64urlBytes(part: string): Uint8Array | null {
  try {
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

// Checks a service-auth token from the account's own server: issued by did, for SERVICE_AUD and REGISTER_LXM, not
// expired, living at most five minutes, and signed with the account's signing key. Returns the key under which the
// database records the token's one use, and when the token expires. Throws AtprotoError with a message for the visitor.
export async function verifyServiceToken(token: string, did: string, signingKey: string | null,
                                         now: number = Date.now()): Promise<{ key: string; expires: string }> {
  const fail = () => new AtprotoError('The sign-in could not be checked. Sign in again.');
  if (typeof token !== 'string' || token.length > 4096) throw fail();
  const parts = token.split('.');
  if (parts.length !== 3) throw fail();
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  const sig = b64urlBytes(parts[2]);
  if (!header || !payload || !sig || typeof header !== 'object' || typeof payload !== 'object') throw fail();
  if (header.alg !== 'ES256K' && header.alg !== 'ES256') throw fail();
  if (['at+jwt', 'refresh+jwt', 'dpop+jwt'].includes(header.typ)) throw fail();
  const seconds = now / 1000;
  if (payload.iss !== did || payload.aud !== SERVICE_AUD || payload.lxm !== REGISTER_LXM) throw fail();
  if (typeof payload.exp !== 'number' || payload.exp <= seconds) throw new AtprotoError('The sign-in has expired. Sign in again.');
  if (payload.exp > seconds + TOKEN_MAX_SECONDS) throw fail();
  if (typeof payload.iat === 'number' && payload.iat > seconds + 60) throw fail();
  if (typeof payload.jti !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(payload.jti)) throw fail();
  if (!signingKey) throw fail();
  let ok = false;
  try {
    ok = await verifySignature(signingKey, new TextEncoder().encode(`${parts[0]}.${parts[1]}`), sig, { jwtAlg: header.alg, allowMalleableSig: true });
  } catch {
    ok = false;
  }
  if (!ok) throw fail();
  return { key: `${did} ${payload.jti}`, expires: new Date(payload.exp * 1000).toISOString() };
}

// One record from the account's own repository, or null when it is not there.
export async function getRecord(pds: string, did: string, collection: string, rkey: string): Promise<{ uri: string; cid: string; value: any } | null> {
  const q = new URLSearchParams({ repo: did, collection, rkey });
  const r = await getJson(`${pds}/xrpc/com.atproto.repo.getRecord?${q}`);
  if (r === null) return null;
  if (typeof r.uri !== 'string' || typeof r.cid !== 'string' || !r.value || typeof r.value !== 'object') {
    throw new AtprotoError(UNREACHABLE);
  }
  return r;
}

// The calendar step ---------------------------------------------------------------------------------------------------
// Build package 3 connects Google Calendar: each session gets one event on the host account with its Meet link, and each
// registration adds the person's email as a guest. Until then SEMINAR_CALENDAR is unset or "off" and nothing here runs;
// admins add registrants to the invite by hand. "stub" is for local checks only: it calls no one, records what it would
// have sent in stubCalls, and makes up an event id and a Meet link on example.test.
//
// Guests must never see each other: every body sent to Google sets guestsCanSeeOtherGuests to false, so one
// registrant's address is never shown to another.

export type CalendarMode = 'off' | 'stub' | 'google';

export function calendarMode(): CalendarMode {
  const v = (Deno.env.get('SEMINAR_CALENDAR') ?? 'off').trim().toLowerCase();
  return v === 'stub' || v === 'google' ? v : 'off';
}

// When registration closes, in minutes before a session starts; it follows the calendar mode. While the calendar step is
// off, admins add the registrants to each session's invite by hand, so registration closes an hour before the start
// and they add the last ones in that hour. Once the step is on, each registrant is added as they register, and
// registration stays open until the start. seminar-register tells the page this number and passes it to
// seminar_register, which enforces it.
export function closeMinutes(): 0 | 60 {
  return calendarMode() === 'off' ? 60 : 0;
}

export interface CalendarSession {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
}

const GUEST_RULES = { guestsCanSeeOtherGuests: false, guestsCanInviteOthers: false, guestsCanModify: false } as const;

// The Google Calendar event for a session (the events.insert body, with a Meet link requested).
export function calendarEventBody(s: CalendarSession) {
  return {
    summary: `MIRA seminar: ${s.title}`,
    start: { dateTime: s.starts_at, timeZone: 'America/New_York' },
    end: { dateTime: s.ends_at, timeZone: 'America/New_York' },
    ...GUEST_RULES,
    conferenceData: { createRequest: { requestId: s.id, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
  };
}

// The change to an event when its time or title changes (the events.patch body).
export function calendarUpdateBody(s: CalendarSession) {
  return {
    summary: `MIRA seminar: ${s.title}`,
    start: { dateTime: s.starts_at, timeZone: 'America/New_York' },
    end: { dateTime: s.ends_at, timeZone: 'America/New_York' },
    ...GUEST_RULES,
  };
}

// The change that adds one guest (the events.patch body; Google replaces the whole guest list, so it carries the
// guests already there).
export function calendarGuestBody(existing: { email: string }[], email: string) {
  const attendees = existing.some((a) => a.email.toLowerCase() === email) ? existing : [...existing, { email }];
  return { attendees, ...GUEST_RULES };
}

export const stubCalls: { kind: string; eventId?: string; body: unknown }[] = [];

export async function createCalendarEvent(s: CalendarSession): Promise<{ eventId: string; meetLink: string }> {
  const body = calendarEventBody(s);
  if (calendarMode() === 'stub') {
    const code = crypto.randomUUID().slice(0, 8);
    stubCalls.push({ kind: 'create', body });
    console.log('calendar stub: create', JSON.stringify({ session: s.id, guestsCanSeeOtherGuests: body.guestsCanSeeOtherGuests }));
    return { eventId: `stub-${code}`, meetLink: `https://meet.example.test/${code}` };
  }
  throw new Error('The Google Calendar step is not built yet.');
}

export async function updateCalendarEvent(eventId: string, s: CalendarSession): Promise<void> {
  const body = calendarUpdateBody(s);
  if (calendarMode() === 'stub') {
    stubCalls.push({ kind: 'update', eventId, body });
    console.log('calendar stub: update', JSON.stringify({ eventId, guestsCanSeeOtherGuests: body.guestsCanSeeOtherGuests }));
    return;
  }
  throw new Error('The Google Calendar step is not built yet.');
}

export async function addCalendarGuest(eventId: string, email: string): Promise<void> {
  const body = calendarGuestBody([], email);
  if (calendarMode() === 'stub') {
    stubCalls.push({ kind: 'guest', eventId, body: { ...body, attendees: body.attendees.length } });
    console.log('calendar stub: add guest', JSON.stringify({ eventId, guestsCanSeeOtherGuests: body.guestsCanSeeOtherGuests }));
    return;
  }
  throw new Error('The Google Calendar step is not built yet.');
}
