// Registers a visitor for one seminar session, by email or by an RSVP from their own ATProto account. Visitors call it
// without an account, so it is deployed with JWT verification off (supabase functions deploy seminar-register
// --no-verify-jwt); the database functions it calls are open to the service role only.
//
// POST { session_id, email, way: "email", name, trap }
// POST { session_id, email, way: "atproto", did, handle, rsvp_uri, proof, trap }
// POST { action: "closing" } answers { closes_minutes_before }: how long before a session starts registration closes
// (closeMinutes, which follows the calendar mode). It counts and saves nothing.
//
// 1. Counts the attempt against the write limit (seminar_note_attempt), before anything else.
// 2. For ATProto: checks proof that the caller controls the account. "proof" is a service-auth token the visitor's own
//    server signed with the account's key (com.atproto.server.getServiceAuth) for audience SERVICE_AUD and method
//    REGISTER_LXM, living at most five minutes; the database accepts each token once. Then it reads the RSVP record from
//    the account's own repository and checks that it is an RSVP of "going" whose subject is this session's event
//    record. A DID and an RSVP address copied from someone else's public records are refused, since the caller cannot
//    sign for that account.
// 3. Saves the registration (seminar_register), which checks every field. A repeat of an address or of an ATProto
//    account saves nothing and gets the same answer as a new registration, so the answer never shows who is on the
//    list; it counts toward the network's limit like a new one.
// 4. For a new registration, when the calendar step is on, adds the email address as a guest on the session's
//    calendar event.
// The answer never holds the Meet link.
import { admin, preflight, reply } from '../_shared/library.ts';
import {
  AtprotoError, DID_RE, GENERIC, GOING, RSVP, UUID, addCalendarGuest, calendarMode, callerAddress, closeMinutes,
  confirmedHandle, getRecord, parseAtUri, refusal, resolveDid, str, verifyServiceToken,
} from '../_shared/seminars.ts';

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return reply(req, 405, { error: GENERIC });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(req, 400, { error: GENERIC });
    if (body.action === 'closing') return reply(req, 200, { closes_minutes_before: closeMinutes() });

    // The spam trap: a field people never see, so only a program fills it in.
    if (str(body.trap)) return reply(req, 400, { error: 'This could not be saved.' });

    const attempt = await admin.rpc('seminar_note_attempt', { p_caller: callerAddress(req) });
    if (attempt.error) return refusal(req, attempt.error);

    const sessionId = str(body.session_id);
    if (!UUID.test(sessionId)) return reply(req, 400, { error: 'That session is not on the page any more. Reload the page.' });
    const way = str(body.way);
    const email = str(body.email);

    let args: Record<string, string | number | null>;
    if (way === 'email') {
      args = {
        p_session_id: sessionId, p_email: email, p_way: 'email', p_attempt_id: attempt.data, p_name: str(body.name),
        p_close_minutes: closeMinutes(),
      };
    } else if (way === 'atproto') {
      const did = str(body.did);
      const rsvpUri = str(body.rsvp_uri);
      const at = parseAtUri(rsvpUri);
      if (!DID_RE.test(did) || !at || at.did !== did || at.collection !== RSVP || !str(body.proof)) {
        return reply(req, 400, { error: 'The RSVP could not be checked.' });
      }
      const { data: session, error } = await admin.from('seminar_sessions').select('atproto_uri').eq('id', sessionId).maybeSingle();
      if (error) return refusal(req, error);
      if (!session) return reply(req, 400, { error: 'That session is not on the page any more. Reload the page.' });
      if (!session.atproto_uri) return reply(req, 400, { error: 'This session is not on ATProto yet. Register with email instead.' });

      let token: { key: string; expires: string };
      let record: { value: any } | null;
      let handle: string | null;
      try {
        const identity = await resolveDid(did);
        token = await verifyServiceToken(str(body.proof), did, identity.signingKey);
        record = await getRecord(identity.pds, did, RSVP, at.rkey);
        handle = await confirmedHandle(did, identity.handle, str(body.handle));
      } catch (e) {
        if (e instanceof AtprotoError) return reply(req, 400, { error: e.message });
        throw e;
      }
      const v = record?.value;
      if (!v || v.$type !== RSVP) return reply(req, 400, { error: 'The RSVP is not in your account. Try again.' });
      if (v.subject?.uri !== session.atproto_uri) return reply(req, 400, { error: 'The RSVP is for another event.' });
      if ((v.status ?? GOING) !== GOING) return reply(req, 400, { error: 'The RSVP does not say you are going.' });

      args = {
        p_session_id: sessionId, p_email: email, p_way: 'atproto', p_attempt_id: attempt.data, p_did: did, p_handle: handle,
        p_rsvp_uri: rsvpUri, p_token_key: token.key, p_token_expires: token.expires, p_close_minutes: closeMinutes(),
      };
    } else {
      return reply(req, 400, { error: 'Choose how to register.' });
    }

    const { data, error } = await admin.rpc('seminar_register', args);
    if (error) return refusal(req, error);

    if (data?.new && calendarMode() !== 'off' && data.calendar_event_id) {
      try {
        await addCalendarGuest(data.calendar_event_id, email.trim().toLowerCase());
        const marked = await admin.rpc('seminar_mark_invited', { p_id: data.id });
        if (marked.error) throw marked.error;
      } catch (e) {
        // The registration stands; an admin can add the guest by hand.
        console.error('calendar step failed', data.id, e instanceof Error ? e.message : e);
      }
    }
    // The same answer for a new registration and a repeat. (With the calendar step on, a new registration waits for
    // Google first and a repeat does not; build package 3 must give both the same timing, or answer before it calls
    // Google.)
    return reply(req, 200, { ok: true });
  } catch (err) {
    console.error(err);
    return reply(req, 500, { error: GENERIC });
  }
});
