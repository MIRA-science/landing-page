// The source of ../atproto.js, the seminars page's ATProto sign-in (OAuth, as a public browser client) and the few
// calls the page makes with it. It is bundled from @atcute/oauth-browser-client and @atcute/identity-resolver by
// build.mjs in this folder; see the comment there for how to rebuild it. Only what the page needs is exposed.
import {
  configureOAuth, createAuthorizationUrl, finalizeAuthorization, OAuthUserAgent, OAuthResponseError,
  deleteStoredSession,
} from '@atcute/oauth-browser-client';
import {
  CompositeDidDocumentResolver, LocalActorResolver, PlcDidDocumentResolver, WebDidDocumentResolver, XrpcHandleResolver,
} from '@atcute/identity-resolver';

let resolver = null;

// clientId and redirectUri: the page's OAuth client. plc: the PLC directory. handles: the service that turns a handle
// into a DID (com.atproto.identity.resolveHandle).
export function configure({ clientId, redirectUri, plc, handles }) {
  resolver = new LocalActorResolver({
    handleResolver: new XrpcHandleResolver({ serviceUrl: handles }),
    didDocumentResolver: new CompositeDidDocumentResolver({
      methods: { plc: new PlcDidDocumentResolver({ apiUrl: plc }), web: new WebDidDocumentResolver() },
    }),
  });
  configureOAuth({ metadata: { client_id: clientId, redirect_uri: redirectUri }, identityResolver: resolver, storageName: 'mira-seminars-oauth' });
}

// The DID, handle, and PDS of a handle or DID, with the handle checked both ways.
export async function resolveActor(identifier) {
  const a = await resolver.resolve(identifier);
  return { did: a.did, handle: a.handle, pds: a.pds };
}

// The address of the account's sign-in page, asking for the narrow scope first. A server that refuses it as an invalid
// scope (one without granular scopes) gets the broad scope instead; "broad" is then true, so that the page can say so
// before it sends the visitor there.
export async function signInUrl(identifier, narrow, broad, state) {
  try {
    return { url: await createAuthorizationUrl({ target: { type: 'account', identifier }, scope: narrow, state }), broad: false };
  } catch (e) {
    if (!(e instanceof OAuthResponseError && e.error === 'invalid_scope')) throw e;
  }
  return { url: await createAuthorizationUrl({ target: { type: 'account', identifier }, scope: broad, state }), broad: true };
}

// After the account's server sends the visitor back: the session and the state given to signInUrl, or null when the
// address holds no answer from a server. Throws when the visitor declined or the answer is not valid.
export async function finishSignIn() {
  const hash = location.hash.slice(1);
  if (!/(^|&)state=/.test(hash) || !/(^|&)(code|error)=/.test(hash)) return null;
  const params = new URLSearchParams(hash);
  history.replaceState(null, '', location.pathname + location.search);
  if (params.get('error')) {
    const err = new Error(params.get('error_description') || params.get('error'));
    err.code = params.get('error');
    throw err;
  }
  const { session, state } = await finalizeAuthorization(params);
  return { did: session.info.sub, pds: session.info.aud, scope: session.token.scope, agent: new OAuthUserAgent(session), state };
}

async function call(agent, method, init) {
  const res = await agent.handle(`/xrpc/${method}`, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.message) || `The account’s server answered ${res.status}.`);
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }
  return data;
}
const post = (agent, method, input) =>
  call(agent, method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });

// Writes a record to the signed-in account's own repository: a new one, or the record at rkey when given.
export async function putRecord(signedIn, collection, record, rkey) {
  const input = { repo: signedIn.did, collection, record };
  if (rkey) return post(signedIn.agent, 'com.atproto.repo.putRecord', { ...input, rkey });
  return post(signedIn.agent, 'com.atproto.repo.createRecord', input);
}

// A service-auth token from the account's own server, signed with the account's key, for one audience and one method,
// expiring at exp, in seconds since 1970 by a server's clock rather than the browser's (com.atproto.server.getServiceAuth).
export async function serviceAuth(signedIn, aud, lxm, exp) {
  const q = new URLSearchParams({ aud, lxm, exp: String(exp) });
  const data = await call(signedIn.agent, `com.atproto.server.getServiceAuth?${q}`, { method: 'GET' });
  if (!data || typeof data.token !== 'string') throw new Error('The account’s server sent no token.');
  return data.token;
}

// Ends the session at the account's server and forgets it here.
export async function signOut(signedIn) {
  try {
    await signedIn.agent.signOut();
  } catch {
    deleteStoredSession(signedIn.did);
  }
}
