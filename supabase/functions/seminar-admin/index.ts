// Seminar admin actions, for library admins (the same check as library-admin): add or edit a session, its speakers, and
// its recording link; add, edit, or delete a speaker; delete a session nobody registered for; delete a
// registration; mark registrations as invited after adding them to the calendar invite by hand; and record the ATProto
// event record that an admin published from the page as MIRA's account.
// Admins read registrations straight from their table, which only they may read. No answer holds a Meet link.
//
// POST { action: "check" }             answers { admin, calendar, publisher }
// POST { action: "save-session", id?, starts_at, ends_at, title, abstract, status, recording_url, speaker_ids }
// POST { action: "delete-session", id }
// POST { action: "save-speaker", id?, name, affiliation, link }
// POST { action: "delete-speaker", id }
// POST { action: "delete-registration", id }
// POST { action: "delete-registrations", ids }
// POST { action: "mark-invited", ids }
// POST { action: "set-atproto", id, uri }
//
// When the calendar step is on, saving a scheduled session creates its calendar event and Meet link, or updates the
// event's time and title. SEMINAR_ATPROTO_DID is MIRA's ATProto account, the only one whose event records are accepted;
// while it is not set, set-atproto refuses.
import { admin, preflight, reply } from '../_shared/library.ts';
import {
  AtprotoError, EVENT, GENERIC, UUID, calendarMode, createCalendarEvent, getRecord, parseAtUri, publisherDid, refusal,
  resolveDid, str, updateCalendarEvent,
} from '../_shared/seminars.ts';

const idOrNull = (v: unknown) => (UUID.test(str(v)) ? str(v) : null);
const textOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

function isoOrNull(v: unknown): string | null {
  const s = str(v);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) return null;
  return Number.isNaN(Date.parse(s)) ? null : s;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return reply(req, 405, { error: GENERIC });
  try {
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return reply(req, 401, { error: 'Sign in first.' });
    const { data: me } = await admin.from('members').select('is_admin').eq('user_id', user.id).maybeSingle();
    if (!me?.is_admin) return reply(req, 403, { error: 'Only library admins can manage seminars.' });

    const body = await req.json().catch(() => ({}));
    const p_admin = user.id;

    switch (body?.action) {
      case 'check':
        // publisher is MIRA's ATProto account (public anyway), so the page can refuse another account before writing.
        return reply(req, 200, { admin: true, calendar: calendarMode(), publisher: publisherDid() });

      case 'save-session': {
        const starts = isoOrNull(body.starts_at);
        const ends = isoOrNull(body.ends_at);
        if (!starts || !ends) return reply(req, 400, { error: 'Give the date, the start time, and the end time.' });
        const speakers = Array.isArray(body.speaker_ids) ? body.speaker_ids : [];
        if (speakers.length > 20 || !speakers.every((s: unknown) => UUID.test(str(s)))) {
          return reply(req, 400, { error: 'One of the speakers is not on the list any more. Reload the page.' });
        }
        const { data, error } = await admin.rpc('seminar_save_session', {
          p_admin,
          p_id: idOrNull(body.id),
          p_starts_at: starts,
          p_ends_at: ends,
          p_title: textOrNull(body.title),
          p_abstract: textOrNull(body.abstract),
          p_status: str(body.status) || 'scheduled',
          p_recording_url: textOrNull(body.recording_url),
          p_speaker_ids: speakers,
        });
        if (error) return refusal(req, error);

        let calendar_error: string | null = null;
        if (calendarMode() !== 'off' && str(body.status || 'scheduled') === 'scheduled') {
          try {
            const session = { id: data.id, title: str(body.title).trim(), starts_at: starts, ends_at: ends };
            const { data: priv } = await admin.from('seminar_private').select('calendar_event_id').eq('session_id', data.id).maybeSingle();
            if (priv?.calendar_event_id) {
              await updateCalendarEvent(priv.calendar_event_id, session);
            } else {
              const made = await createCalendarEvent(session);
              const set = await admin.rpc('seminar_set_calendar', { p_id: data.id, p_event_id: made.eventId, p_meet_link: made.meetLink });
              if (set.error) throw set.error;
            }
          } catch (e) {
            console.error('calendar step failed', data.id, e instanceof Error ? e.message : e);
            calendar_error = 'The session is saved. Its calendar event could not be created or updated.';
          }
        }
        return reply(req, 200, { id: data.id, calendar_error });
      }

      case 'delete-session': {
        const { data, error } = await admin.rpc('seminar_delete_session', { p_admin, p_id: idOrNull(body.id) });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'save-speaker': {
        const { data, error } = await admin.rpc('seminar_save_speaker', {
          p_admin,
          p_id: idOrNull(body.id),
          p_name: textOrNull(body.name),
          p_affiliation: textOrNull(body.affiliation),
          p_link: textOrNull(body.link),
        });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'delete-speaker': {
        const { data, error } = await admin.rpc('seminar_delete_speaker', { p_admin, p_id: idOrNull(body.id) });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'delete-registration': {
        const { data, error } = await admin.rpc('seminar_delete_registration', { p_admin, p_id: idOrNull(body.id) });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'delete-registrations': {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        if (ids.length > 2000) return reply(req, 400, { error: 'Delete at most 2,000 registrations at a time.' });
        if (!ids.length || !ids.every((x: unknown) => UUID.test(str(x)))) {
          return reply(req, 400, { error: 'Choose the registrations to delete.' });
        }
        const { data, error } = await admin.rpc('seminar_admin_delete_registrations', { p_admin, p_ids: ids });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'mark-invited': {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        if (ids.length > 2000) return reply(req, 400, { error: 'Mark at most 2,000 registrations at a time.' });
        if (!ids.length || !ids.every((x: unknown) => UUID.test(str(x)))) {
          return reply(req, 400, { error: 'Choose the registrations to mark.' });
        }
        const { data, error } = await admin.rpc('seminar_admin_mark_invited', { p_admin, p_ids: ids });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      case 'set-atproto': {
        // Fail closed: with no publishing account set, no event record is accepted.
        const publisher = publisherDid();
        if (!publisher) return reply(req, 400, { error: 'Publishing to ATProto is off until MIRA’s ATProto account is set.' });
        const id = idOrNull(body.id);
        const at = parseAtUri(str(body.uri));
        if (!id || !at || at.collection !== EVENT) return reply(req, 400, { error: 'That is not the address of a calendar event record.' });
        if (at.did !== publisher) return reply(req, 400, { error: 'Sign in with MIRA’s own ATProto account to publish.' });
        let record;
        try {
          const identity = await resolveDid(at.did);
          record = await getRecord(identity.pds, at.did, EVENT, at.rkey);
        } catch (e) {
          if (e instanceof AtprotoError) return reply(req, 400, { error: `The event record could not be read. ${e.message}` });
          throw e;
        }
        const v = record?.value;
        if (!v || v.$type !== EVENT) return reply(req, 400, { error: 'The event record is not on the account.' });
        const links = Array.isArray(v.uris) ? v.uris.map((u: any) => str(u?.uri)) : [];
        if (!links.some((u: string) => u.endsWith(`#session-${id}`))) {
          return reply(req, 400, { error: 'The event record does not point at this session.' });
        }
        const { data, error } = await admin.rpc('seminar_set_atproto', { p_admin, p_id: id, p_uri: record!.uri, p_cid: record!.cid });
        return error ? refusal(req, error) : reply(req, 200, data);
      }

      default:
        return reply(req, 400, { error: 'Unknown action.' });
    }
  } catch (err) {
    console.error(err);
    return reply(req, 500, { error: GENERIC });
  }
});
