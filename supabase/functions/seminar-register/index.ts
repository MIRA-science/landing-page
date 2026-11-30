// Registers a visitor for one seminar session, by email or by an RSVP from their own ATProto account. Visitors call it
// without an account, so it is deployed with JWT verification off (supabase functions deploy seminar-register
// --no-verify-jwt); the database functions it calls are open to the service role only.
//
// POST { session_id, email, way: "email", name, trap }
// POST { session_id, email, way: "atproto", did, handle, rsvp_uri, trap }
//
// 1. Counts the attempt against the write limit (seminar_note_attempt), before anything else.
// 2. For ATProto: reads the RSVP record from the visitor's own repository, at the server their DID document names,
//    and checks that it is an RSVP of "going" whose subject is this session's event record.
// 3. Saves the registration (seminar_register), which checks every field and refuses a second registration of the
//    same email address, or of the same ATProto account, for the same session.
// 4. When the calendar step is on, adds the email address as a guest on the session's calendar event.
// The answer never holds the Meet link.
import { admin, preflight, reply } from '../_shared/library.ts';
import {
  AtprotoError, DID_RE, GENERIC, GOING, HANDLE_RE, RSVP, UUID, addCalendarGuest, calendarMode, callerAddress,
  getRecord, parseAtUri, refusal, resolveDid, str,
} from '../_shared/seminars.ts';

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return reply(req, 405, { error: GENERIC });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(req, 400, { error: GENERIC });

    // The spam trap: a field people never see, so only a program fills it in.
    if (str(body.trap)) return reply(req, 400, { error: 'This could not be saved.' });

    const limit = await admin.rpc('seminar_note_attempt', { p_caller: callerAddress(req) });
    if (limit.error) return refusal(req, limit.error);

    const sessionId = str(body.session_id);
    if (!UUID.test(sessionId)) return reply(req, 400, { error: 'That session is not on the page any more. Reload the page.' });
    const way = str(body.way);
    const email = str(body.email);

    let args: Record<string, string | null>;
    if (way === 'email') {
      args = { p_session_id: sessionId, p_email: email, p_way: 'email', p_name: str(body.name) };
    } else if (way === 'atproto') {
      const did = str(body.did);
      const rsvpUri = str(body.rsvp_uri);
      const at = parseAtUri(rsvpUri);
      if (!DID_RE.test(did) || !at || at.did !== did || at.collection !== RSVP) {
        return reply(req, 400, { error: 'The RSVP could not be checked.' });
      }
      const { data: session, error } = await admin.from('seminar_sessions').select('atproto_uri').eq('id', sessionId).maybeSingle();
      if (error) return refusal(req, error);
      if (!session) return reply(req, 400, { error: 'That session is not on the page any more. Reload the page.' });
      if (!session.atproto_uri) return reply(req, 400, { error: 'This session is not on ATProto yet. Register with email instead.' });

      let identity: { pds: string; handle: string | null };
      let record: { value: any } | null;
      try {
        identity = await resolveDid(did);
        record = await getRecord(identity.pds, did, RSVP, at.rkey);
      } catch (e) {
        if (e instanceof AtprotoError) return reply(req, 400, { error: `The RSVP could not be checked. ${e.message}` });
        throw e;
      }
      const v = record?.value;
      if (!v || v.$type !== RSVP) return reply(req, 400, { error: 'The RSVP is not on your account. Try again.' });
      if (v.subject?.uri !== session.atproto_uri) return reply(req, 400, { error: 'The RSVP is for another event.' });
      if ((v.status ?? GOING) !== GOING) return reply(req, 400, { error: 'The RSVP does not say you are going.' });

      // The handle is kept only when the account's DID document names the same one the browser signed in with.
      const given = str(body.handle).toLowerCase();
      const handle = identity.handle && HANDLE_RE.test(given) && identity.handle === given ? identity.handle : null;
      args = { p_session_id: sessionId, p_email: email, p_way: 'atproto', p_did: did, p_handle: handle, p_rsvp_uri: rsvpUri };
    } else {
      return reply(req, 400, { error: 'Choose how to register.' });
    }

    const { data, error } = await admin.rpc('seminar_register', args);
    if (error) return refusal(req, error);

    let invited = false;
    if (calendarMode() !== 'off' && data?.calendar_event_id) {
      try {
        await addCalendarGuest(data.calendar_event_id, email.trim().toLowerCase());
        const marked = await admin.rpc('seminar_mark_invited', { p_id: data.id });
        if (marked.error) throw marked.error;
        invited = true;
      } catch (e) {
        // The registration stands; an admin can add the guest by hand.
        console.error('calendar step failed', data.id, e instanceof Error ? e.message : e);
      }
    }
    return reply(req, 200, { ok: true, invited });
  } catch (err) {
    console.error(err);
    return reply(req, 500, { error: GENERIC });
  }
});
