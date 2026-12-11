// Captures newsletter signups from mira.science (/api/subscribe). Visitors call it without an account, so it is
// deployed with JWT verification off (supabase functions deploy subscribe --no-verify-jwt); the database function it
// calls is open to the service role only.
//
// POST { email, source?: "hero" | "get-involved" | "blog-kickoff", company?: "" }
import { admin, preflight, reply } from '../_shared/library.ts';

const GENERIC = 'Something went wrong. Please try again.';

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return reply(req, 405, { error: 'Method not allowed.' });

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply(req, 400, { error: 'Invalid request.' });
    }

    // Honeypot: the hidden "company" field is only filled by bots. Return success without storing anything.
    if (typeof body.company === 'string' && body.company.trim() !== '') {
      return reply(req, 200, { success: true });
    }

    const email = typeof body.email === 'string' ? body.email : '';
    const source = typeof body.source === 'string' ? body.source : null;
    const caller = (req.headers.get('cf-connecting-ip') ?? '').trim();

    const { error } = await admin.rpc('newsletter_subscribe', {
      p_email: email,
      p_source: source,
      p_caller: caller,
    });

    if (error) {
      if (error.code === 'P0001' && error.message) {
        return reply(req, 400, { error: error.message });
      }
      console.error('subscribe error:', error);
      return reply(req, 500, { error: GENERIC });
    }

    return reply(req, 200, { success: true });
  } catch (err) {
    console.error('subscribe unexpected error:', err);
    return reply(req, 500, { error: GENERIC });
  }
});
