// The seminars page's ATProto sign-in (OAuth, as a public browser client) and the calls it makes. Do not edit by hand:
// it is built from atproto-src/entry.js by atproto-src/build.mjs. It bundles these npm packages, whose licence texts
// are in atproto-src/LICENSES.txt:
//   @atcute/identity-resolver@2.0.3 (0BSD)
//   @atcute/identity@2.0.2 (0BSD)
//   @atcute/lexicons@2.1.1 (0BSD)
//   @atcute/multibase@1.2.5 (0BSD)
//   @atcute/oauth-browser-client@5.1.0 (0BSD)
//   @atcute/oauth-crypto@1.0.1 (0BSD)
//   @atcute/uint8array@1.2.1 (0BSD)
//   @atcute/util-fetch@2.1.0 (0BSD)
//   nanoid@5.1.16 (MIT)
//   nanoid@6.0.2 (MIT)
//   valibot@1.5.0 (MIT)
//
// nanoid@5.1.16:
// The MIT License (MIT)
//
// Copyright 2017 Andrey Sitnik <andrey@sitnik.es>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of
// this software and associated documentation files (the "Software"), to deal in
// the Software without restriction, including without limitation the rights to
// use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
// the Software, and to permit persons to whom the Software is furnished to do so,
// subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
// FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
// IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
// CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// nanoid@6.0.2:
// The MIT License (MIT)
//
// Copyright 2017 Andrey Sitnik <andrey@sitnik.es>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of
// this software and associated documentation files (the "Software"), to deal in
// the Software without restriction, including without limitation the rights to
// use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
// the Software, and to permit persons to whom the Software is furnished to do so,
// subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
// FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
// COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
// IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
// CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// valibot@1.5.0:
// MIT License
//
// Copyright (c) Fabian Hiller
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// node_modules/@atcute/oauth-browser-client/dist/utils/runtime.js
var getLockManager = () => {
  const locks = globalThis.navigator?.locks;
  if (locks === void 0) {
    throw new Error(`web locks api is unavailable, a secure context is required`);
  }
  return locks;
};

// node_modules/@atcute/oauth-browser-client/dist/store/db.js
var SCHEMA_VERSION = "2";
var CLEANUP_DELAY = 1e4;
var isExpired = (envelope, now) => {
  return envelope.expiresAt !== null && now > envelope.expiresAt;
};
var createOAuthDatabase = ({ name }) => {
  const controller = new AbortController();
  const signal = controller.signal;
  const channel = new BroadcastChannel(`${name}:sync`);
  signal.addEventListener("abort", () => channel.close());
  const versionKey = `${name}:version`;
  let migrated;
  try {
    migrated = localStorage.getItem(versionKey) === SCHEMA_VERSION;
  } catch {
    migrated = true;
  }
  const createStore = (subname, computeExpiry, persistUpdatedAt = false) => {
    const prefix = `${name}:${subname}:`;
    const legacyKey = `${name}:${subname}`;
    const observed = /* @__PURE__ */ new Map();
    const watchers = /* @__PURE__ */ new Set();
    let lastRevision = 0;
    const notify = (key) => {
      for (const watcher of watchers) {
        watcher(key);
      }
    };
    const assertOpen = () => {
      if (signal.aborted) {
        throw new Error(`store closed`);
      }
    };
    const readStored = (key) => {
      let raw;
      try {
        raw = localStorage.getItem(prefix + key);
      } catch {
        return;
      }
      if (raw === null) {
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object") {
          return;
        }
        return { ...parsed, revision: parsed.revision ?? 0 };
      } catch {
        return;
      }
    };
    const readEnvelope = (key) => {
      assertOpen();
      const stored = readStored(key);
      const entry = observed.get(key);
      if (entry === void 0) {
        return stored;
      }
      if (stored === void 0) {
        return entry.envelope;
      }
      return entry.revision > stored.revision ? entry.envelope : stored;
    };
    const publish = (key, envelope, revision) => {
      try {
        channel.postMessage({ store: subname, key, envelope, revision });
      } catch {
      }
    };
    const ingest = (key, envelope, revision) => {
      if (envelope === null) {
        observed.delete(key);
        notify(key);
        return;
      }
      const current = observed.get(key);
      if (current !== void 0 && current.revision >= revision) {
        return;
      }
      observed.set(key, { envelope, revision });
      notify(key);
    };
    channel.addEventListener("message", (ev) => {
      const data = ev.data;
      if (data !== null && typeof data === "object" && data.store === subname) {
        ingest(data.key, data.envelope, data.revision);
      }
    }, { signal });
    globalThis.addEventListener("storage", (ev) => {
      if (ev.key === null || !ev.key.startsWith(prefix)) {
        return;
      }
      const key = ev.key.slice(prefix.length);
      if (ev.newValue === null) {
        ingest(key, null, 0);
        return;
      }
      try {
        const parsed = JSON.parse(ev.newValue);
        if (parsed !== null && typeof parsed === "object") {
          ingest(key, parsed, parsed.revision ?? 0);
        }
      } catch {
      }
    }, { signal });
    const scanStorageKeys = () => {
      const keys = [];
      try {
        for (let idx = 0, len = localStorage.length; idx < len; idx++) {
          const storageKey = localStorage.key(idx);
          if (storageKey !== null && storageKey.startsWith(prefix)) {
            keys.push(storageKey.slice(prefix.length));
          }
        }
      } catch {
      }
      return keys;
    };
    if (!migrated) {
      migrateLegacyStore(legacyKey, prefix);
    }
    {
      const cleanup = async (lock) => {
        if (!lock || signal.aborted) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, CLEANUP_DELAY));
        if (signal.aborted) {
          return;
        }
        const now = Date.now();
        for (const key of scanStorageKeys()) {
          const envelope = readStored(key);
          if (envelope === void 0 || !isExpired(envelope, now)) {
            continue;
          }
          try {
            localStorage.removeItem(prefix + key);
          } catch {
          }
        }
      };
      getLockManager().request(`${prefix}cleanup`, { ifAvailable: true }, cleanup);
    }
    return {
      get(key) {
        const envelope = readEnvelope(key);
        if (envelope === void 0 || isExpired(envelope, Date.now())) {
          return;
        }
        return envelope.value;
      },
      getRecord(key) {
        const envelope = readEnvelope(key);
        if (envelope === void 0 || isExpired(envelope, Date.now())) {
          return;
        }
        return { value: envelope.value, revision: envelope.revision };
      },
      getWithLapsed(key) {
        const envelope = readEnvelope(key);
        const now = Date.now();
        if (envelope === void 0 || isExpired(envelope, now)) {
          return [void 0, Infinity];
        }
        const updatedAt = envelope.updatedAt;
        if (updatedAt === void 0) {
          return [envelope.value, Infinity];
        }
        return [envelope.value, now - updatedAt];
      },
      set(key, value) {
        const previous = readEnvelope(key);
        const revision = Math.max((previous?.revision ?? 0) + 1, lastRevision + 1, Date.now());
        lastRevision = revision;
        const envelope = {
          value,
          expiresAt: computeExpiry(value),
          updatedAt: persistUpdatedAt ? Date.now() : void 0,
          revision
        };
        try {
          localStorage.setItem(prefix + key, JSON.stringify(envelope));
        } catch (err) {
          observed.set(key, { envelope, revision: envelope.revision, unpersisted: true });
          notify(key);
          throw err;
        }
        observed.set(key, { envelope, revision: envelope.revision });
        notify(key);
        publish(key, envelope, envelope.revision);
        return envelope.revision;
      },
      delete(key) {
        assertOpen();
        try {
          localStorage.removeItem(prefix + key);
        } catch {
        }
        observed.delete(key);
        notify(key);
        publish(key, null, 0);
      },
      keys() {
        assertOpen();
        const now = Date.now();
        const found = new Set(scanStorageKeys());
        for (const [key, entry] of observed) {
          if (entry.unpersisted) {
            found.add(key);
          }
        }
        const keys = [];
        for (const key of found) {
          const envelope = readEnvelope(key);
          if (envelope !== void 0 && !isExpired(envelope, now)) {
            keys.push(key);
          }
        }
        return keys;
      },
      watch(listener) {
        watchers.add(listener);
        return () => {
          watchers.delete(listener);
        };
      }
    };
  };
  const database2 = {
    dispose: () => {
      controller.abort();
    },
    sessions: createStore("sessions", ({ token }) => {
      if (token.refresh) {
        return null;
      }
      return token.expires_at ?? null;
    }),
    states: createStore("states", (_item) => Date.now() + 10 * 60 * 1e3),
    // 10 minutes
    // The reference PDS have nonces that expire after 3 minutes, while other
    // implementations can have varying expiration times.
    // Stored for 24 hours.
    dpopNonces: createStore("dpopNonces", (_item) => Date.now() + 24 * 60 * 60 * 1e3, true),
    inflightDpop: /* @__PURE__ */ new Map()
  };
  if (!migrated) {
    try {
      localStorage.setItem(versionKey, SCHEMA_VERSION);
    } catch {
    }
  }
  return database2;
};
var migrateLegacyStore = (legacyKey, prefix) => {
  let raw;
  try {
    raw = localStorage.getItem(legacyKey);
  } catch {
    return;
  }
  if (raw === null) {
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (parsed === null || typeof parsed !== "object") {
    return;
  }
  for (const key in parsed) {
    const item = parsed[key];
    if (item === null || typeof item !== "object") {
      continue;
    }
    const storageKey = prefix + key;
    try {
      if (localStorage.getItem(storageKey) !== null) {
        continue;
      }
      const envelope = {
        value: item.value,
        expiresAt: item.expiresAt ?? null,
        updatedAt: item.updatedAt,
        revision: 1
      };
      localStorage.setItem(storageKey, JSON.stringify(envelope));
    } catch {
      return;
    }
  }
};

// node_modules/@atcute/oauth-browser-client/dist/environment.js
var CLIENT_ID;
var REDIRECT_URI;
var fetchClientAssertion;
var onPersistError;
var database;
var identityResolver;
var configureOAuth = (options) => {
  ({ identityResolver, fetchClientAssertion, onPersistError } = options);
  ({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI } = options.metadata);
  database?.dispose();
  database = createOAuthDatabase({ name: options.storageName ?? "atcute-oauth" });
};

// node_modules/@atcute/oauth-browser-client/dist/errors.js
var LoginError = class extends Error {
  name = "LoginError";
};
var AuthorizationError = class extends Error {
  name = "AuthorizationError";
  /** OAuth error code, e.g. `access_denied` */
  error;
  /** server-provided `error_description`, if present */
  description;
  /**
   * @param error OAuth error code
   * @param description server-provided error description
   */
  constructor(error, description) {
    super(description || error);
    this.error = error;
    this.description = description;
  }
};
var ResolverError = class extends Error {
  name = "ResolverError";
};
var TokenRefreshError = class extends Error {
  name = "TokenRefreshError";
  sub;
  constructor(sub, message, options) {
    super(message, options);
    this.sub = sub;
  }
};
var OAuthResponseError = class extends Error {
  name = "OAuthResponseError";
  response;
  // oxlint-disable-next-line typescript/no-explicit-any
  data;
  error;
  description;
  // oxlint-disable-next-line typescript/no-explicit-any
  constructor(response2, data) {
    const error = ifString(ifObject(data)?.["error"]);
    const errorDescription = ifString(ifObject(data)?.["error_description"]);
    const messageError = error ? `"${error}"` : "unknown";
    const messageDesc = errorDescription ? `: ${errorDescription}` : "";
    const message = `OAuth ${messageError} error${messageDesc}`;
    super(message);
    this.response = response2;
    this.data = data;
    this.error = error;
    this.description = errorDescription;
  }
  get status() {
    return this.response.status;
  }
  get headers() {
    return this.response.headers;
  }
};
var FetchResponseError = class extends Error {
  name = "FetchResponseError";
  response;
  status;
  constructor(response2, status, message) {
    super(message);
    this.response = response2;
    this.status = status;
  }
};
var ifString = (v) => {
  return typeof v === "string" ? v : void 0;
};
var ifObject = (v) => {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : void 0;
};

// node_modules/@atcute/oauth-crypto/node_modules/nanoid/url-alphabet/index.js
var urlAlphabet = "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

// node_modules/@atcute/oauth-crypto/node_modules/nanoid/index.browser.js
var nanoid = (size = 21) => {
  let id = "";
  let bytes = crypto.getRandomValues(new Uint8Array(size |= 0));
  while (size--) {
    id += urlAlphabet[bytes[size] & 63];
  }
  return id;
};

// node_modules/@atcute/uint8array/dist/index.js
var textEncoder = new TextEncoder();
var textDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
var subtle = crypto.subtle;
var encodeUtf8 = (str) => {
  return textEncoder.encode(str);
};
var _fromCharCode = String.fromCharCode;
var toSha256 = async (buffer) => {
  return new Uint8Array(await subtle.digest("SHA-256", buffer));
};

// node_modules/@atcute/multibase/dist/utils.js
var createRfc4648Encode = (alphabet, bitsPerChar, pad) => {
  return (bytes) => {
    const mask = (1 << bitsPerChar) - 1;
    let str = "";
    let bits = 0;
    let buffer = 0;
    for (let i = 0; i < bytes.length; ++i) {
      buffer = buffer << 8 | bytes[i];
      bits += 8;
      while (bits > bitsPerChar) {
        bits -= bitsPerChar;
        str += alphabet[mask & buffer >> bits];
      }
    }
    if (bits !== 0) {
      str += alphabet[mask & buffer << bitsPerChar - bits];
    }
    if (pad) {
      while ((str.length * bitsPerChar & 7) !== 0) {
        str += "=";
      }
    }
    return str;
  };
};

// node_modules/@atcute/multibase/dist/bases/base64-web-native.js
var toBase64Url = (bytes) => {
  return bytes.toBase64({ alphabet: "base64url", omitPadding: true });
};

// node_modules/@atcute/multibase/dist/bases/base64-web-polyfill.js
var BASE64URL_CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
var toBase64Url2 = /* @__PURE__ */ createRfc4648Encode(BASE64URL_CHARSET, 6, false);

// node_modules/@atcute/multibase/dist/bases/base64-web.js
var HAS_NATIVE_SUPPORT = "fromBase64" in Uint8Array;
var toBase64Url3 = !HAS_NATIVE_SUPPORT ? toBase64Url2 : toBase64Url;

// node_modules/@atcute/oauth-crypto/dist/internal/crypto.js
var HASH_BY_ALG = {
  ES256: "SHA-256",
  ES384: "SHA-384",
  ES512: "SHA-512",
  PS256: "SHA-256",
  PS384: "SHA-384",
  PS512: "SHA-512",
  RS256: "SHA-256",
  RS384: "SHA-384",
  RS512: "SHA-512"
};
var CURVE_BY_ALG = {
  ES256: "P-256",
  ES384: "P-384",
  ES512: "P-521",
  PS256: null,
  PS384: null,
  PS512: null,
  RS256: null,
  RS384: null,
  RS512: null
};
var getHashName = (alg) => {
  return HASH_BY_ALG[alg];
};
var getNamedCurve = (alg) => {
  return CURVE_BY_ALG[alg];
};
var getSignAlgorithm = (alg) => {
  if (alg.startsWith("ES")) {
    return { name: "ECDSA", hash: { name: getHashName(alg) } };
  }
  if (alg.startsWith("PS")) {
    return {
      name: "RSA-PSS",
      hash: { name: getHashName(alg) },
      saltLength: getHashLength(getHashName(alg))
    };
  }
  return { name: "RSASSA-PKCS1-v1_5" };
};
var getImportAlgorithm = (alg, curve) => {
  if (alg.startsWith("ES")) {
    const namedCurve = curve ?? getNamedCurve(alg);
    if (!namedCurve) {
      throw new Error(`unable to determine curve for ${alg}`);
    }
    return { name: "ECDSA", namedCurve };
  }
  if (alg.startsWith("PS")) {
    return { name: "RSA-PSS", hash: { name: getHashName(alg) } };
  }
  return { name: "RSASSA-PKCS1-v1_5", hash: { name: getHashName(alg) } };
};
var getGenerateAlgorithm = (alg) => {
  const curve = getNamedCurve(alg);
  if (curve) {
    return { name: "ECDSA", namedCurve: curve };
  }
  const hash = { name: getHashName(alg) };
  return {
    name: alg.startsWith("PS") ? "RSA-PSS" : "RSASSA-PKCS1-v1_5",
    hash,
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1])
  };
};
var getHashLength = (hash) => {
  switch (hash) {
    case "SHA-256": {
      return 32;
    }
    case "SHA-384": {
      return 48;
    }
    case "SHA-512": {
      return 64;
    }
  }
};

// node_modules/@atcute/oauth-crypto/dist/internal/jwk.js
var SIGNING_ALGORITHMS = [
  "ES256",
  "ES384",
  "ES512",
  "PS256",
  "PS384",
  "PS512",
  "RS256",
  "RS384",
  "RS512"
];
var isSigningAlgorithm = (alg) => {
  return SIGNING_ALGORITHMS.includes(alg);
};
var derivePublicJwk = (privateJwk, kid, alg) => {
  if (privateJwk.kty === "EC") {
    const { crv, x, y } = privateJwk;
    return { kty: "EC", crv, x, y, kid, alg, use: "sig" };
  }
  if (privateJwk.kty === "RSA") {
    const { n, e } = privateJwk;
    return { kty: "RSA", n, e, kid, alg, use: "sig" };
  }
  throw new Error(`unsupported key type`);
};
var importPrivateKeyFromJwk = async (jwk, alg) => {
  if (!("d" in jwk) || !jwk.d) {
    throw new Error(`expected a private key (missing 'd' parameter)`);
  }
  if (jwk.kty === "EC" && !alg.startsWith("ES")) {
    throw new Error(`algorithm ${alg} does not match ec key`);
  }
  if (jwk.kty === "RSA" && alg.startsWith("ES")) {
    throw new Error(`algorithm ${alg} does not match rsa key`);
  }
  const algorithm = getImportAlgorithm(alg, jwk.kty === "EC" ? jwk.crv : void 0);
  const key = await crypto.subtle.importKey("jwk", jwk, algorithm, true, ["sign"]);
  if (!(key instanceof CryptoKey)) {
    throw new Error(`expected asymmetric key, got symmetric`);
  }
  return key;
};
var exportPrivateJwkFromKey = async (key, alg, kid) => {
  const jwk = await crypto.subtle.exportKey("jwk", key);
  jwk.alg = alg;
  if (kid) {
    jwk.kid = kid;
  }
  return jwk;
};

// node_modules/@atcute/oauth-crypto/dist/internal/key-cache.js
var keyCache = /* @__PURE__ */ new WeakMap();
var getCachedKeyMaterial = async (jwk) => {
  const cached = keyCache.get(jwk);
  if (cached) {
    return cached;
  }
  const { alg } = jwk;
  const cryptoKey = await importPrivateKeyFromJwk(jwk, alg);
  const publicJwk = derivePublicJwk(jwk, jwk.kid, alg);
  const material = { cryptoKey, publicJwk };
  keyCache.set(jwk, material);
  return material;
};
var setCachedKeyMaterial = (jwk, cryptoKey) => {
  const publicJwk = derivePublicJwk(jwk, jwk.kid, jwk.alg);
  keyCache.set(jwk, { cryptoKey, publicJwk });
};

// node_modules/@atcute/oauth-crypto/dist/jwt/index.js
var signJwt = async (params) => {
  const { header, payload, key, alg } = params;
  const fullHeader = { ...header, alg };
  const headerSegment = encodeSegment(fullHeader);
  const payloadSegment = encodeSegment(payload);
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = await crypto.subtle.sign(getSignAlgorithm(alg), key, encodeUtf8(signingInput));
  const signatureSegment = toBase64Url3(new Uint8Array(signature));
  return `${signingInput}.${signatureSegment}`;
};
var encodeSegment = (value) => {
  return toBase64Url3(encodeUtf8(JSON.stringify(value)));
};

// node_modules/@atcute/oauth-crypto/dist/hash/sha256.js
var sha256Base64Url = async (input) => {
  const bytes = encodeUtf8(input);
  const digest = await toSha256(bytes);
  return toBase64Url3(digest);
};

// node_modules/@atcute/oauth-crypto/dist/dpop/proof.js
var createDpopProofSigner = (jwk) => {
  const alg = jwk.alg;
  let materialPromise;
  return async (htm, htu, nonce, ath) => {
    materialPromise ||= getCachedKeyMaterial(jwk);
    const { cryptoKey, publicJwk } = await materialPromise;
    const now = Math.floor(Date.now() / 1e3);
    return signJwt({
      header: {
        typ: "dpop+jwt",
        jwk: publicJwk
      },
      payload: {
        htm,
        htu,
        iat: now,
        jti: nanoid(24),
        nonce,
        ath
      },
      key: cryptoKey,
      alg
    });
  };
};

// node_modules/@atcute/oauth-crypto/dist/dpop/generate-key.js
var PREFERRED_ALGORITHMS = [
  "ES256",
  "ES384",
  "ES512",
  "PS256",
  "PS384",
  "PS512",
  "RS256",
  "RS384",
  "RS512"
];
var sortAlgorithms = (algs) => {
  return algs.toSorted((a, b) => {
    const aIdx = PREFERRED_ALGORITHMS.indexOf(a);
    const bIdx = PREFERRED_ALGORITHMS.indexOf(b);
    if (aIdx === -1 && bIdx === -1) {
      return 0;
    }
    if (aIdx === -1) {
      return 1;
    }
    if (bIdx === -1) {
      return -1;
    }
    return aIdx - bIdx;
  });
};
var generateDpopKey = async (supportedAlgs) => {
  const normalized = supportedAlgs?.filter(isSigningAlgorithm) ?? [];
  if (supportedAlgs?.length && normalized.length === 0) {
    throw new Error(`no supported algorithms provided`);
  }
  const algs = normalized.length ? sortAlgorithms(normalized) : ["ES256"];
  const errors = [];
  for (const alg of algs) {
    try {
      const pair = await crypto.subtle.generateKey(getGenerateAlgorithm(alg), true, ["sign", "verify"]);
      const jwk = await exportPrivateJwkFromKey(pair.privateKey, alg);
      setCachedKeyMaterial(jwk, pair.privateKey);
      return jwk;
    } catch (err) {
      errors.push(err);
    }
  }
  throw new AggregateError(errors, `failed to generate DPoP key for any of: ${algs.join(", ")}`);
};

// node_modules/valibot/dist/index.mjs
var store$4;
var DEFAULT_CONFIG = {
  lang: void 0,
  message: void 0,
  abortEarly: void 0,
  abortPipeEarly: void 0
};
// @__NO_SIDE_EFFECTS__
function getGlobalConfig(config$1) {
  if (!config$1 && !store$4) return DEFAULT_CONFIG;
  return {
    lang: config$1?.lang ?? store$4?.lang,
    message: config$1?.message,
    abortEarly: config$1?.abortEarly ?? store$4?.abortEarly,
    abortPipeEarly: config$1?.abortPipeEarly ?? store$4?.abortPipeEarly
  };
}
var store$3;
// @__NO_SIDE_EFFECTS__
function getGlobalMessage(lang) {
  return store$3?.get(lang);
}
var store$2;
// @__NO_SIDE_EFFECTS__
function getSchemaMessage(lang) {
  return store$2?.get(lang);
}
var store$1;
// @__NO_SIDE_EFFECTS__
function getSpecificMessage(reference, lang) {
  return store$1?.get(reference)?.get(lang);
}
// @__NO_SIDE_EFFECTS__
function _stringify(input) {
  const type = typeof input;
  if (type === "string") return `"${input}"`;
  if (type === "number" || type === "bigint" || type === "boolean") return `${input}`;
  if (type === "object" || type === "function") return (input && Object.getPrototypeOf(input)?.constructor?.name) ?? "null";
  return type;
}
function _addIssue(context, label, dataset, config$1, other) {
  const input = other && "input" in other ? other.input : dataset.value;
  const expected = other?.expected ?? context.expects ?? null;
  const received = other?.received ?? /* @__PURE__ */ _stringify(input);
  const issue = {
    kind: context.kind,
    type: context.type,
    input,
    expected,
    received,
    message: `Invalid ${label}: ${expected ? `Expected ${expected} but r` : "R"}eceived ${received}`,
    requirement: context.requirement,
    path: other?.path,
    issues: other?.issues,
    lang: config$1.lang,
    abortEarly: config$1.abortEarly,
    abortPipeEarly: config$1.abortPipeEarly
  };
  const isSchema = context.kind === "schema";
  const message$1 = other?.message ?? context.message ?? /* @__PURE__ */ getSpecificMessage(context.reference, issue.lang) ?? (isSchema ? /* @__PURE__ */ getSchemaMessage(issue.lang) : null) ?? config$1.message ?? /* @__PURE__ */ getGlobalMessage(issue.lang);
  if (message$1 !== void 0) issue.message = typeof message$1 === "function" ? message$1(issue) : message$1;
  if (isSchema) dataset.typed = false;
  if (dataset.issues) dataset.issues.push(issue);
  else dataset.issues = [issue];
}
// @__NO_SIDE_EFFECTS__
function _isValidObjectKey(object$1, key) {
  return Object.prototype.hasOwnProperty.call(object$1, key) && key !== "__proto__" && key !== "prototype" && key !== "constructor";
}
// @__NO_SIDE_EFFECTS__
function _joinExpects(values$1, separator) {
  const list = [...new Set(values$1)];
  if (list.length > 1) return `(${list.join(` ${separator} `)})`;
  return list[0] ?? "never";
}
function _standardSchema(schema) {
  schema["~standard"] = {
    version: 1,
    vendor: "valibot",
    validate: (value$1) => schema["~run"]({ value: value$1 }, /* @__PURE__ */ getGlobalConfig())
  };
  return schema;
}
var ValiError = class extends Error {
  /**
  * Creates a Valibot error with useful information.
  *
  * @param issues The error issues.
  */
  constructor(issues) {
    super(issues[0].message);
    this.name = "ValiError";
    this.issues = issues;
  }
};
// @__NO_SIDE_EFFECTS__
function check(requirement, message$1) {
  return {
    kind: "validation",
    type: "check",
    reference: check,
    async: false,
    expects: null,
    requirement,
    message: message$1,
    "~run"(dataset, config$1) {
      if (dataset.typed && !this.requirement(dataset.value)) _addIssue(this, "input", dataset, config$1);
      return dataset;
    }
  };
}
// @__NO_SIDE_EFFECTS__
function regex(requirement, message$1) {
  return {
    kind: "validation",
    type: "regex",
    reference: regex,
    async: false,
    expects: `${requirement}`,
    requirement,
    message: message$1,
    "~run"(dataset, config$1) {
      if (dataset.typed && !this.requirement.test(dataset.value)) _addIssue(this, "format", dataset, config$1);
      return dataset;
    }
  };
}
// @__NO_SIDE_EFFECTS__
function getFallback(schema, dataset, config$1) {
  return typeof schema.fallback === "function" ? schema.fallback(dataset, config$1) : schema.fallback;
}
// @__NO_SIDE_EFFECTS__
function forward(action, path) {
  return {
    ...action,
    "~run"(dataset, config$1) {
      const prevIssues = dataset.issues && [...dataset.issues];
      dataset = action["~run"](dataset, config$1);
      if (dataset.issues) {
        for (const issue of dataset.issues) if (!prevIssues?.includes(issue)) {
          let pathInput = dataset.value;
          for (const key of path) {
            const pathValue = pathInput[key];
            const pathItem = {
              type: "unknown",
              origin: "value",
              input: pathInput,
              key,
              value: pathValue
            };
            if (issue.path) issue.path.push(pathItem);
            else issue.path = [pathItem];
            if (!pathValue) break;
            pathInput = pathValue;
          }
        }
      }
      return dataset;
    }
  };
}
// @__NO_SIDE_EFFECTS__
function getDefault(schema, dataset, config$1) {
  return typeof schema.default === "function" ? schema.default(dataset, config$1) : schema.default;
}
// @__NO_SIDE_EFFECTS__
function array(item, message$1) {
  return _standardSchema({
    kind: "schema",
    type: "array",
    reference: array,
    expects: "Array",
    async: false,
    item,
    message: message$1,
    "~run"(dataset, config$1) {
      const input = dataset.value;
      if (Array.isArray(input)) {
        dataset.typed = true;
        dataset.value = [];
        for (let key = 0; key < input.length; key++) {
          const value$1 = input[key];
          const itemDataset = this.item["~run"]({ value: value$1 }, config$1);
          if (itemDataset.issues) {
            const pathItem = {
              type: "array",
              origin: "value",
              input,
              key,
              value: value$1
            };
            for (const issue of itemDataset.issues) {
              if (issue.path) issue.path.unshift(pathItem);
              else issue.path = [pathItem];
              dataset.issues?.push(issue);
            }
            if (!dataset.issues) dataset.issues = itemDataset.issues;
            if (config$1.abortEarly) {
              dataset.typed = false;
              break;
            }
          }
          if (!itemDataset.typed) dataset.typed = false;
          dataset.value.push(itemDataset.value);
        }
      } else _addIssue(this, "type", dataset, config$1);
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function custom(check$1, message$1) {
  return _standardSchema({
    kind: "schema",
    type: "custom",
    reference: custom,
    expects: "unknown",
    async: false,
    check: check$1,
    message: message$1,
    "~run"(dataset, config$1) {
      if (this.check(dataset.value)) dataset.typed = true;
      else _addIssue(this, "type", dataset, config$1);
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function looseObject(entries$1, message$1) {
  return _standardSchema({
    kind: "schema",
    type: "loose_object",
    reference: looseObject,
    expects: "Object",
    async: false,
    entries: entries$1,
    message: message$1,
    "~run"(dataset, config$1) {
      const input = dataset.value;
      if (input && typeof input === "object") {
        dataset.typed = true;
        dataset.value = {};
        for (const key in this.entries) {
          const valueSchema = this.entries[key];
          if (key in input || (valueSchema.type === "exact_optional" || valueSchema.type === "optional" || valueSchema.type === "nullish") && valueSchema.default !== void 0) {
            const value$1 = key in input ? input[key] : /* @__PURE__ */ getDefault(valueSchema);
            const valueDataset = valueSchema["~run"]({ value: value$1 }, config$1);
            if (valueDataset.issues) {
              const pathItem = {
                type: "object",
                origin: "value",
                input,
                key,
                value: value$1
              };
              for (const issue of valueDataset.issues) {
                if (issue.path) issue.path.unshift(pathItem);
                else issue.path = [pathItem];
                dataset.issues?.push(issue);
              }
              if (!dataset.issues) dataset.issues = valueDataset.issues;
              if (config$1.abortEarly) {
                dataset.typed = false;
                break;
              }
            }
            if (!valueDataset.typed) dataset.typed = false;
            dataset.value[key] = valueDataset.value;
          } else if (valueSchema.fallback !== void 0) dataset.value[key] = /* @__PURE__ */ getFallback(valueSchema);
          else if (valueSchema.type !== "exact_optional" && valueSchema.type !== "optional" && valueSchema.type !== "nullish") {
            _addIssue(this, "key", dataset, config$1, {
              input: void 0,
              expected: `"${key}"`,
              path: [{
                type: "object",
                origin: "key",
                input,
                key,
                value: input[key]
              }]
            });
            if (config$1.abortEarly) break;
          }
        }
        if (!dataset.issues || !config$1.abortEarly) {
          for (const key in input) if (/* @__PURE__ */ _isValidObjectKey(input, key) && !Object.prototype.hasOwnProperty.call(this.entries, key)) dataset.value[key] = input[key];
        }
      } else _addIssue(this, "type", dataset, config$1);
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function optional(wrapped, default_) {
  return _standardSchema({
    kind: "schema",
    type: "optional",
    reference: optional,
    expects: `(${wrapped.expects} | undefined)`,
    async: false,
    wrapped,
    default: default_,
    "~run"(dataset, config$1) {
      if (dataset.value === void 0) {
        if (this.default !== void 0) dataset.value = /* @__PURE__ */ getDefault(this, dataset, config$1);
        if (dataset.value === void 0) {
          dataset.typed = true;
          return dataset;
        }
      }
      return this.wrapped["~run"](dataset, config$1);
    }
  });
}
// @__NO_SIDE_EFFECTS__
function record(key, value$1, message$1) {
  return _standardSchema({
    kind: "schema",
    type: "record",
    reference: record,
    expects: "Object",
    async: false,
    key,
    value: value$1,
    message: message$1,
    "~run"(dataset, config$1) {
      const input = dataset.value;
      if (input && typeof input === "object") {
        dataset.typed = true;
        dataset.value = {};
        for (const entryKey in input) if (/* @__PURE__ */ _isValidObjectKey(input, entryKey)) {
          const entryValue = input[entryKey];
          const keyDataset = this.key["~run"]({ value: entryKey }, config$1);
          if (keyDataset.issues) {
            const pathItem = {
              type: "object",
              origin: "key",
              input,
              key: entryKey,
              value: entryValue
            };
            for (const issue of keyDataset.issues) {
              issue.path = [pathItem];
              dataset.issues?.push(issue);
            }
            if (!dataset.issues) dataset.issues = keyDataset.issues;
            if (config$1.abortEarly) {
              dataset.typed = false;
              break;
            }
          }
          const valueDataset = this.value["~run"]({ value: entryValue }, config$1);
          if (valueDataset.issues) {
            const pathItem = {
              type: "object",
              origin: "value",
              input,
              key: entryKey,
              value: entryValue
            };
            for (const issue of valueDataset.issues) {
              if (issue.path) issue.path.unshift(pathItem);
              else issue.path = [pathItem];
              dataset.issues?.push(issue);
            }
            if (!dataset.issues) dataset.issues = valueDataset.issues;
            if (config$1.abortEarly) {
              dataset.typed = false;
              break;
            }
          }
          if (!keyDataset.typed || !valueDataset.typed) dataset.typed = false;
          if (keyDataset.typed) dataset.value[keyDataset.value] = valueDataset.value;
        }
      } else _addIssue(this, "type", dataset, config$1);
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function string(message$1) {
  return _standardSchema({
    kind: "schema",
    type: "string",
    reference: string,
    expects: "string",
    async: false,
    message: message$1,
    "~run"(dataset, config$1) {
      if (typeof dataset.value === "string") dataset.typed = true;
      else _addIssue(this, "type", dataset, config$1);
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function _subIssues(datasets) {
  let issues;
  if (datasets) for (const dataset of datasets) if (issues) for (const issue of dataset.issues) issues.push(issue);
  else issues = dataset.issues;
  return issues;
}
// @__NO_SIDE_EFFECTS__
function union(options, message$1) {
  return _standardSchema({
    kind: "schema",
    type: "union",
    reference: union,
    expects: /* @__PURE__ */ _joinExpects(options.map((option) => option.expects), "|"),
    async: false,
    options,
    message: message$1,
    "~run"(dataset, config$1) {
      let validDataset;
      let typedDatasets;
      let untypedDatasets;
      for (const schema of this.options) {
        const optionDataset = schema["~run"]({ value: dataset.value }, config$1);
        if (optionDataset.typed) if (optionDataset.issues) if (typedDatasets) typedDatasets.push(optionDataset);
        else typedDatasets = [optionDataset];
        else {
          validDataset = optionDataset;
          break;
        }
        else if (untypedDatasets) untypedDatasets.push(optionDataset);
        else untypedDatasets = [optionDataset];
      }
      if (validDataset) return validDataset;
      if (typedDatasets) {
        if (typedDatasets.length === 1) return typedDatasets[0];
        _addIssue(this, "type", dataset, config$1, { issues: /* @__PURE__ */ _subIssues(typedDatasets) });
        dataset.typed = true;
      } else if (untypedDatasets?.length === 1) return untypedDatasets[0];
      else _addIssue(this, "type", dataset, config$1, { issues: /* @__PURE__ */ _subIssues(untypedDatasets) });
      return dataset;
    }
  });
}
// @__NO_SIDE_EFFECTS__
function unknown() {
  return _standardSchema({
    kind: "schema",
    type: "unknown",
    reference: unknown,
    expects: "unknown",
    async: false,
    "~run"(dataset) {
      dataset.typed = true;
      return dataset;
    }
  });
}
function parse(schema, input, config$1) {
  const dataset = schema["~run"]({ value: input }, /* @__PURE__ */ getGlobalConfig(config$1));
  if (dataset.issues) throw new ValiError(dataset.issues);
  return dataset.value;
}
// @__NO_SIDE_EFFECTS__
function pipe(...pipe$1) {
  return _standardSchema({
    ...pipe$1[0],
    pipe: pipe$1,
    "~run"(dataset, config$1) {
      for (const item of pipe$1) if (item.kind !== "metadata") {
        if (dataset.issues && (item.kind === "schema" || item.kind === "transformation")) {
          dataset.typed = false;
          break;
        }
        if (!dataset.issues || !config$1.abortEarly && !config$1.abortPipeEarly) dataset = item["~run"](dataset, config$1);
      }
      return dataset;
    }
  });
}

// node_modules/@atcute/oauth-crypto/dist/hash/pkce.js
var generatePkce = async (length = 64) => {
  const verifier = nanoid(length);
  const challenge = await sha256Base64Url(verifier);
  return { verifier, challenge, method: "S256" };
};

// node_modules/nanoid/url-alphabet/index.js
var urlAlphabet2 = "57X6y3wQZNzYjJB2L_10pxbackgroundhimselfUTF-8DEMOGRAPHICSVqvt4KW9";

// node_modules/nanoid/index.browser.js
var nanoid2 = (size = 21) => {
  var id = "";
  var bytes = crypto.getRandomValues(new Uint8Array(size |= 0));
  while (size--) {
    id += urlAlphabet2[bytes[size] & 63];
  }
  return id;
};

// node_modules/@atcute/oauth-browser-client/dist/utils/response.js
var extractContentType = (headers) => {
  return headers.get("content-type")?.split(";")[0];
};

// node_modules/@atcute/oauth-browser-client/dist/utils/strings.js
var isUrlParseSupported = "parse" in URL;
var isValidUrl = (urlString) => {
  let url = null;
  if (isUrlParseSupported) {
    url = URL.parse(urlString);
  } else {
    try {
      url = new URL(urlString);
    } catch {
    }
  }
  if (url !== null) {
    return url.protocol === "https:" || url.protocol === "http:";
  }
  return false;
};

// node_modules/@atcute/oauth-browser-client/dist/resolvers.js
var resolveFromIdentifier = async (ident) => {
  const identity = await identityResolver.resolve(ident);
  return {
    identity,
    metadata: await getMetadataFromResourceServer(identity.pds)
  };
};
var resolveFromService = async (host) => {
  try {
    const metadata = await getMetadataFromResourceServer(host);
    return { metadata };
  } catch (err) {
    if (err instanceof ResolverError) {
      try {
        const metadata = await getOAuthAuthorizationServerMetadata(host);
        return { metadata };
      } catch {
      }
    }
    throw err;
  }
};
var getOAuthProtectedResourceMetadata = async (host) => {
  const url = new URL(`/.well-known/oauth-protected-resource`, host);
  const response2 = await fetch(url.href, {
    redirect: "manual",
    headers: {
      accept: "application/json"
    }
  });
  if (response2.status !== 200 || extractContentType(response2.headers) !== "application/json") {
    throw new ResolverError(`unexpected response`);
  }
  const metadata = await response2.json();
  if (metadata.resource !== url.origin) {
    throw new ResolverError(`unexpected issuer`);
  }
  return metadata;
};
var getOAuthAuthorizationServerMetadata = async (host) => {
  const url = new URL(`/.well-known/oauth-authorization-server`, host);
  const response2 = await fetch(url.href, {
    redirect: "manual",
    headers: {
      accept: "application/json"
    }
  });
  if (response2.status !== 200 || extractContentType(response2.headers) !== "application/json") {
    throw new ResolverError(`unexpected response`);
  }
  const metadata = await response2.json();
  if (metadata.issuer !== url.origin) {
    throw new ResolverError(`unexpected issuer`);
  }
  if (!isValidUrl(metadata.authorization_endpoint)) {
    throw new ResolverError(`authorization server provided incorrect authorization endpoint`);
  }
  if (!metadata.client_id_metadata_document_supported) {
    throw new ResolverError(`authorization server does not support 'client_id_metadata_document'`);
  }
  if (!metadata.pushed_authorization_request_endpoint) {
    throw new ResolverError(`authorization server does not support 'pushed_authorization request'`);
  }
  if (metadata.response_types_supported) {
    if (!metadata.response_types_supported.includes("code")) {
      throw new ResolverError(`authorization server does not support 'code' response type`);
    }
  }
  return metadata;
};
var getMetadataFromResourceServer = async (input) => {
  const rs_metadata = await getOAuthProtectedResourceMetadata(input);
  if (rs_metadata.authorization_servers?.length !== 1) {
    throw new ResolverError(`expected exactly one authorization server in the listing`);
  }
  const issuer = rs_metadata.authorization_servers[0];
  const as_metadata = await getOAuthAuthorizationServerMetadata(issuer);
  if (as_metadata.protected_resources) {
    if (!as_metadata.protected_resources.includes(rs_metadata.resource)) {
      throw new ResolverError(`server is not in authorization server's jurisdiction`);
    }
  }
  return as_metadata;
};

// node_modules/@atcute/oauth-browser-client/dist/dpop.js
var NONCE_FRESHNESS = 3 * 60 * 1e3;
var NONCE_GATE_TIMEOUT = 5e3;
var raceTimeout = async (promise, ms) => {
  let timer;
  try {
    await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
};
var createDPoPFetch = (dpopKey, isAuthServer) => {
  const nonces = database.dpopNonces;
  const pending2 = database.inflightDpop;
  const sign = createDpopProofSigner(dpopKey);
  return async (input, init) => {
    const hasUnrepeatableBody = init?.body instanceof ReadableStream || input instanceof Request && init?.body == null && input.body !== null;
    const request = new Request(input, init);
    const authorizationHeader = request.headers.get("authorization");
    const ath = authorizationHeader?.startsWith("DPoP ") ? await sha256Base64Url(authorizationHeader.slice(5)) : void 0;
    const { method, url } = request;
    const { origin, pathname } = new URL(url);
    const htu = origin + pathname;
    {
      const inflight = pending2.get(origin);
      if (inflight) {
        await raceTimeout(inflight.promise, NONCE_GATE_TIMEOUT);
      }
    }
    let initNonce;
    let expiredOrMissing = false;
    try {
      const [nonce, lapsed] = nonces.getWithLapsed(origin);
      initNonce = nonce;
      expiredOrMissing = lapsed > NONCE_FRESHNESS;
    } catch {
    }
    let gate;
    if (expiredOrMissing) {
      pending2.set(origin, gate = Promise.withResolvers());
    }
    let nextNonce;
    try {
      const initProof = await sign(method, htu, initNonce, ath);
      request.headers.set("dpop", initProof);
      const initResponse = await fetch(request);
      nextNonce = initResponse.headers.get("dpop-nonce");
      if (nextNonce !== null && (nextNonce !== initNonce || expiredOrMissing)) {
        try {
          nonces.set(origin, nextNonce);
        } catch {
        }
      }
      if (nextNonce === null || nextNonce === initNonce) {
        return initResponse;
      }
      const shouldRetry = await isUseDpopNonceError(initResponse, isAuthServer);
      if (!shouldRetry) {
        return initResponse;
      }
      if (hasUnrepeatableBody) {
        return initResponse;
      }
    } finally {
      if (gate) {
        if (pending2.get(origin) === gate) {
          pending2.delete(origin);
        }
        gate.resolve();
      }
    }
    {
      const nextProof = await sign(method, htu, nextNonce, ath);
      const nextRequest = new Request(input, init);
      nextRequest.headers.set("dpop", nextProof);
      const retryResponse = await fetch(nextRequest);
      const retryNonce = retryResponse.headers.get("dpop-nonce");
      if (retryNonce !== null && retryNonce !== nextNonce) {
        try {
          nonces.set(origin, retryNonce);
        } catch {
        }
      }
      return retryResponse;
    }
  };
};
var isUseDpopNonceError = async (response2, isAuthServer) => {
  if (isAuthServer === void 0 || isAuthServer === false) {
    if (response2.status === 401) {
      const wwwAuth = response2.headers.get("www-authenticate");
      if (wwwAuth?.startsWith("DPoP")) {
        return wwwAuth.includes('error="use_dpop_nonce"');
      }
    }
  }
  if (isAuthServer === void 0 || isAuthServer === true) {
    if (response2.status === 400 && extractContentType(response2.headers) === "application/json") {
      try {
        const json = await response2.clone().json();
        return typeof json === "object" && json?.["error"] === "use_dpop_nonce";
      } catch {
        return false;
      }
    }
  }
  return false;
};

// node_modules/@atcute/oauth-browser-client/dist/utils/misc.js
var pick = (obj, keys) => {
  const cloned = {};
  for (let idx = 0, len = keys.length; idx < len; idx++) {
    const key = keys[idx];
    cloned[key] = obj[key];
  }
  return cloned;
};

// node_modules/@atcute/oauth-browser-client/dist/agents/server-agent.js
var OAuthServerAgent = class {
  #fetch;
  #metadata;
  #dpopKey;
  constructor(metadata, dpopKey) {
    this.#metadata = metadata;
    this.#dpopKey = dpopKey;
    this.#fetch = createDPoPFetch(dpopKey, true);
  }
  // oxlint-disable-next-line typescript/no-explicit-any
  async request(endpoint, payload) {
    const url = this.#metadata[`${endpoint}_endpoint`];
    if (!url) {
      throw new Error(`no endpoint for ${endpoint}`);
    }
    if ((endpoint === "token" || endpoint === "pushed_authorization_request") && fetchClientAssertion !== void 0) {
      const sign = createDpopProofSigner(this.#dpopKey);
      const assertion = await fetchClientAssertion({
        aud: this.#metadata.issuer,
        createDpopProof: async (url2, nonce) => {
          return await sign("POST", url2, nonce, void 0);
        }
      });
      payload = { ...payload, ...assertion };
    }
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(payload)) {
      if (value !== void 0) {
        body.set(key, value);
      }
    }
    body.set("client_id", CLIENT_ID);
    const response2 = await this.#fetch(url, {
      method: "post",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString()
    });
    if (extractContentType(response2.headers) !== "application/json") {
      throw new FetchResponseError(response2, 2, `unexpected content-type`);
    }
    const json = await response2.json();
    if (response2.ok) {
      return json;
    } else {
      throw new OAuthResponseError(response2, json);
    }
  }
  async revoke(token) {
    try {
      await this.request("revocation", { token });
    } catch {
    }
  }
  async exchangeCode(code, verifier) {
    const response2 = await this.request("token", {
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
      code,
      code_verifier: verifier
    });
    let token;
    try {
      token = this.#processTokenResponse(response2);
    } catch (err) {
      await this.revoke(response2.access_token);
      throw err;
    }
    const sub = response2.sub;
    const resolved = await resolveFromIdentifier(sub);
    if (resolved.metadata.issuer !== this.#metadata.issuer) {
      await this.revoke(token.access);
      throw new TypeError(`issuer mismatch; got ${resolved.metadata.issuer}`);
    }
    return {
      token,
      info: {
        sub,
        aud: resolved.identity.pds,
        server: pick(resolved.metadata, [
          "issuer",
          "authorization_endpoint",
          "introspection_endpoint",
          "pushed_authorization_request_endpoint",
          "revocation_endpoint",
          "token_endpoint"
        ])
      }
    };
  }
  async refresh({ sub, token }) {
    if (!token.refresh) {
      throw new TokenRefreshError(sub, "no refresh token available");
    }
    const response2 = await this.request("token", {
      grant_type: "refresh_token",
      refresh_token: token.refresh
    });
    if (sub !== response2.sub) {
      throw new TokenRefreshError(sub, `sub mismatch in token response; got ${response2.sub}`);
    }
    return this.#processTokenResponse(response2, token);
  }
  #processTokenResponse(res, previous) {
    if (!res.sub) {
      throw new TypeError(`missing sub field in token response`);
    }
    if (!res.scope) {
      throw new TypeError(`missing scope field in token response`);
    }
    if (res.token_type !== "DPoP") {
      throw new TypeError(`token response returned a non-dpop token`);
    }
    return {
      scope: res.scope,
      // RFC 6749 §6, the refresh token is only replaced when a new one is issued
      refresh: res.refresh_token ?? previous?.refresh,
      access: res.access_token,
      type: res.token_type,
      expires_at: typeof res.expires_in === "number" ? Date.now() + res.expires_in * 1e3 : void 0
    };
  }
};

// node_modules/@atcute/oauth-browser-client/dist/agents/sessions.js
var pending = /* @__PURE__ */ new Map();
var RECONCILE_TIMEOUT = 2e3;
var getSession = async (sub, options) => {
  options?.signal?.throwIfAborted();
  const staleAccessToken = options?.staleAccessToken;
  let allowStored = isTokenUsable;
  if (options?.noCache || staleAccessToken !== void 0) {
    allowStored = returnFalse;
  } else if (options?.allowStale) {
    allowStored = returnTrue;
  }
  let previousExecutionFlow;
  while (previousExecutionFlow = pending.get(sub)) {
    try {
      const { isFresh, value: value2 } = await previousExecutionFlow;
      if (isFresh || allowStored(value2)) {
        return value2;
      }
    } catch {
    }
    options?.signal?.throwIfAborted();
  }
  const run = async () => {
    const record2 = database.sessions.getRecord(sub);
    if (record2 === void 0) {
      throw new TokenRefreshError(sub, `session deleted`);
    }
    if (staleAccessToken !== void 0 && record2.value.token.access !== staleAccessToken) {
      return { isFresh: true, value: record2.value };
    }
    if (allowStored(record2.value)) {
      return { isFresh: false, value: record2.value };
    }
    const { rotated, session } = await refreshToken(sub, record2);
    if (rotated) {
      storeSession(sub, session);
    }
    return { isFresh: true, value: session };
  };
  let promise = getLockManager().request(`atcute-oauth:${sub}`, run);
  promise = promise.finally(() => pending.delete(sub));
  if (pending.has(sub)) {
    throw new Error("concurrent request for the same key");
  }
  pending.set(sub, promise);
  const { value } = await promise;
  return value;
};
var storeSession = (sub, newSession) => {
  try {
    database.sessions.set(sub, newSession);
  } catch (err) {
    onPersistError?.(sub, err);
  }
};
var deleteStoredSession = (sub) => {
  database.sessions.delete(sub);
};
var returnTrue = () => true;
var returnFalse = () => false;
var waitForNewerRevision = async (sub, revision) => {
  const changed = () => database.sessions.getRecord(sub)?.revision !== revision;
  if (changed()) {
    return true;
  }
  let unwatch;
  let timer;
  try {
    return await new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), RECONCILE_TIMEOUT);
      unwatch = database.sessions.watch((key) => {
        if (key === sub && changed()) {
          resolve(true);
        }
      });
    });
  } finally {
    clearTimeout(timer);
    unwatch?.();
  }
};
var refreshToken = async (sub, record2) => {
  const { dpopKey, info, token } = record2.value;
  const server = new OAuthServerAgent(info.server, dpopKey);
  try {
    const newToken = await server.refresh({ sub: info.sub, token });
    return { rotated: true, session: { dpopKey, info, token: newToken } };
  } catch (cause) {
    if (cause instanceof OAuthResponseError && cause.status === 400 && cause.error === "invalid_grant") {
      if (await waitForNewerRevision(sub, record2.revision)) {
        const reconciled = database.sessions.getRecord(sub);
        if (reconciled !== void 0) {
          return { rotated: false, session: reconciled.value };
        }
      }
      throw new TokenRefreshError(sub, `session was revoked`, { cause });
    }
    throw cause;
  }
};
var isTokenUsable = ({ token }) => {
  const expires = token.expires_at;
  return expires == null || Date.now() + 6e4 <= expires;
};

// node_modules/@atcute/oauth-browser-client/dist/agents/exchange.js
var createAuthorizationUrl = async (options) => {
  const { target, scope, state = null, ...reqs } = options;
  let resolved;
  switch (target.type) {
    case "account": {
      resolved = await resolveFromIdentifier(target.identifier);
      break;
    }
    case "pds": {
      resolved = await resolveFromService(target.serviceUrl);
    }
  }
  const { identity, metadata } = resolved;
  const loginHint = identity ? identity.handle !== "handle.invalid" ? identity.handle : identity.did : void 0;
  const sid = nanoid2(24);
  const pkce = await generatePkce();
  const dpopKey = await generateDpopKey(["ES256"]);
  const params = {
    display: reqs.display,
    ui_locales: reqs.locale,
    prompt: reqs.prompt,
    redirect_uri: REDIRECT_URI,
    code_challenge: pkce.challenge,
    code_challenge_method: pkce.method,
    state: sid,
    login_hint: loginHint,
    response_mode: "fragment",
    response_type: "code",
    scope
  };
  database.states.set(sid, {
    dpopKey,
    metadata,
    verifier: pkce.verifier,
    state
  });
  const server = new OAuthServerAgent(metadata, dpopKey);
  const response2 = await server.request("pushed_authorization_request", params);
  const authUrl = new URL(metadata.authorization_endpoint);
  authUrl.searchParams.set("client_id", CLIENT_ID);
  authUrl.searchParams.set("request_uri", response2.request_uri);
  return authUrl;
};
var finalizeAuthorization = async (params) => {
  const issuer = params.get("iss");
  const sid = params.get("state");
  const code = params.get("code");
  const error = params.get("error");
  if (!sid || !(code || error)) {
    throw new LoginError(`missing parameters`);
  }
  const stored = database.states.get(sid);
  if (stored) {
    database.states.delete(sid);
  } else {
    throw new LoginError(`unknown state provided`);
  }
  if (error) {
    throw new AuthorizationError(error, params.get("error_description") ?? void 0);
  }
  if (!code) {
    throw new LoginError(`missing code parameter`);
  }
  const dpopKey = stored.dpopKey;
  const metadata = stored.metadata;
  const state = stored.state ?? null;
  if (issuer === null) {
    throw new LoginError(`missing issuer parameter`);
  } else if (issuer !== metadata.issuer) {
    throw new LoginError(`issuer mismatch`);
  }
  const server = new OAuthServerAgent(metadata, dpopKey);
  const { info, token } = await server.exchangeCode(code, stored.verifier);
  const sub = info.sub;
  const session = { dpopKey, info, token };
  storeSession(sub, session);
  return { session, state };
};

// node_modules/@atcute/oauth-browser-client/dist/agents/user-agent.js
var OAuthUserAgent = class {
  #fetch;
  #getSessionPromise;
  session;
  constructor(session) {
    this.session = session;
    this.#fetch = createDPoPFetch(session.dpopKey, false);
  }
  get sub() {
    return this.session.info.sub;
  }
  getSession(options) {
    const promise = getSession(this.session.info.sub, options);
    promise.then((session) => {
      this.#adoptSession(session);
    }, () => {
    }).finally(() => {
      if (this.#getSessionPromise === promise) {
        this.#getSessionPromise = void 0;
      }
    });
    return this.#getSessionPromise = promise;
  }
  async signOut() {
    const sub = this.session.info.sub;
    try {
      const { dpopKey, info, token } = await getSession(sub, { allowStale: true });
      const server = new OAuthServerAgent(info.server, dpopKey);
      await server.revoke(token.refresh ?? token.access);
    } finally {
      deleteStoredSession(sub);
    }
  }
  async handle(pathname, init) {
    await this.#getSessionPromise;
    const headers = new Headers(init?.headers);
    let session = this.session;
    let url = new URL(pathname, session.info.aud);
    headers.set("authorization", `${session.token.type} ${session.token.access}`);
    const response2 = await this.#fetch(url.href, { ...init, headers });
    if (!isInvalidTokenResponse(response2)) {
      return response2;
    }
    const rejected = session.token.access;
    try {
      const inflight = this.#getSessionPromise;
      session = inflight ? await inflight : await this.getSession({ staleAccessToken: rejected });
      if (session.token.access === rejected) {
        session = await this.getSession({ staleAccessToken: rejected });
      }
    } catch {
      return response2;
    }
    if (init?.body instanceof ReadableStream) {
      return response2;
    }
    url = new URL(pathname, session.info.aud);
    headers.set("authorization", `${session.token.type} ${session.token.access}`);
    return await this.#fetch(url.href, { ...init, headers });
  }
  #adoptSession(session) {
    if (session.dpopKey.d !== this.session.dpopKey.d) {
      this.#fetch = createDPoPFetch(session.dpopKey, false);
    }
    this.session = session;
  }
};
var isInvalidTokenResponse = (response2) => {
  if (response2.status !== 401) {
    return false;
  }
  const auth = response2.headers.get("www-authenticate");
  return auth != null && (auth.startsWith("Bearer ") || auth.startsWith("DPoP ")) && auth.includes('error="invalid_token"');
};

// node_modules/@atcute/identity/dist/typedefs.js
var typedefs_exports = {};
__export(typedefs_exports, {
  didDocument: () => didDocument,
  didRelativeUri: () => didRelativeUri,
  didString: () => didString,
  multibaseString: () => multibaseString,
  rfc3968UriSchema: () => rfc3968UriSchema,
  service: () => service,
  verificationMethod: () => verificationMethod
});

// node_modules/@atcute/lexicons/dist/syntax/did.js
var DID_RE = /^did:([a-z]+):([a-zA-Z0-9._:%-]*[a-zA-Z0-9._-])$/;
var isDid = /* @__NO_SIDE_EFFECTS__ */ (input) => {
  return typeof input === "string" && input.length >= 7 && input.length <= 2048 && DID_RE.test(input);
};

// node_modules/@atcute/lexicons/dist/syntax/utils/ascii.js
var isAsciiAlpha = /* @__NO_SIDE_EFFECTS__ */ (c) => {
  return c >= 65 && c <= 90 || c >= 97 && c <= 122;
};
var isAsciiAlphaNum = /* @__NO_SIDE_EFFECTS__ */ (c) => {
  return /* @__PURE__ */ isAsciiAlpha(c) || c >= 48 && c <= 57;
};

// node_modules/@atcute/lexicons/dist/syntax/handle.js
var isValidLabel = (input, start, end) => {
  const len = end - start;
  if (len === 0 || len > 63) {
    return false;
  }
  const first = input.charCodeAt(start);
  if (!isAsciiAlphaNum(first)) {
    return false;
  }
  if (len > 1) {
    if (!isAsciiAlphaNum(input.charCodeAt(end - 1))) {
      return false;
    }
    for (let j = start + 1; j < end - 1; j++) {
      const c = input.charCodeAt(j);
      if (!isAsciiAlphaNum(c) && c !== 45) {
        return false;
      }
    }
  }
  return true;
};
var isHandle = /* @__NO_SIDE_EFFECTS__ */ (input) => {
  if (typeof input !== "string") {
    return false;
  }
  const len = input.length;
  if (len < 3 || len > 253) {
    return false;
  }
  let labelStart = 0;
  let labelCount = 0;
  let lastLabelStart = 0;
  for (let i = 0; i <= len; i++) {
    if (i === len || input.charCodeAt(i) === 46) {
      if (!isValidLabel(input, labelStart, i)) {
        return false;
      }
      lastLabelStart = labelStart;
      labelStart = i + 1;
      labelCount++;
    }
  }
  if (labelCount < 2) {
    return false;
  }
  return isAsciiAlpha(input.charCodeAt(lastLabelStart));
};

// node_modules/@atcute/identity/dist/typedefs.js
var FRAGMENT_RE = /^#[^#]+$/;
var MULTIBASE_RE = /^z[a-km-zA-HJ-NP-Z1-9]+$/;
var rfc3968UriSchema = pipe(string(), check((input) => URL.canParse(input), `must be a url`));
var didRelativeUri = pipe(string(), check((input) => FRAGMENT_RE.test(input) || URL.canParse(input), `must be a did relative uri`));
var multibaseString = pipe(string(), regex(MULTIBASE_RE, `must be a base58 multibase`));
var didString = custom(isDid, `must be a did`);
var verificationMethod = pipe(looseObject({
  id: didRelativeUri,
  type: string(),
  controller: didString,
  publicKeyMultibase: optional(multibaseString),
  publicKeyJwk: optional(record(string(), unknown()))
}), forward(check((input) => {
  switch (input.type) {
    case "Multikey":
    case "EcdsaSecp256k1VerificationKey2019":
    case "EcdsaSecp256r1VerificationKey2019": {
      return input.publicKeyMultibase !== void 0;
    }
  }
  return true;
}, `missing public key multibase`), ["publicKeyMultibase"]));
var service = looseObject({
  // should've only been RFC3968, but did:plc uses relative URIs.
  id: didRelativeUri,
  type: union([string(), array(string())]),
  serviceEndpoint: union([
    rfc3968UriSchema,
    record(string(), rfc3968UriSchema),
    array(union([rfc3968UriSchema, record(string(), rfc3968UriSchema)]))
  ])
});
var hasDuplicates = (arr, key = (x) => x) => {
  const seen = /* @__PURE__ */ new Set();
  for (const item of arr) {
    const k = key(item);
    if (seen.has(k)) {
      return true;
    }
    seen.add(k);
  }
  return false;
};
var didDocument = pipe(looseObject({
  "@context": optional(array(rfc3968UriSchema)),
  id: didString,
  alsoKnownAs: optional(pipe(array(rfc3968UriSchema), check((input) => !hasDuplicates(input), `duplicate aka entries`))),
  verificationMethod: optional(pipe(array(verificationMethod), check((input) => !hasDuplicates(input, (m) => m.id), `duplicate verification method ids`))),
  service: optional(array(service)),
  controller: optional(union([didString, array(didString)])),
  authentication: optional(array(union([didRelativeUri, verificationMethod])))
}), check((input) => {
  const services = input.service;
  if (!services?.length) {
    return true;
  }
  const did = input.id;
  const identifiers = services.map((s) => s.id[0] === "#" ? did + s.id : s.id);
  return !hasDuplicates(identifiers);
}, `duplicate service ids`));

// node_modules/@atcute/identity/dist/utils.js
var isUrlParseSupported2 = "parse" in URL;
var isAtprotoServiceEndpoint = (input) => {
  let url = null;
  if (isUrlParseSupported2) {
    url = URL.parse(input);
  } else {
    try {
      url = new URL(input);
    } catch {
    }
  }
  return url !== null && (url.protocol === "https:" || url.protocol === "http:") && url.pathname === "/" && url.search === "" && url.hash === "";
};
var getAtprotoHandle = (doc) => {
  const alsoKnownAs = doc.alsoKnownAs;
  if (!alsoKnownAs) {
    return null;
  }
  const PREFIX = "at://";
  for (let idx = 0, len = alsoKnownAs.length; idx < len; idx++) {
    const aka = alsoKnownAs[idx];
    if (!aka.startsWith(PREFIX)) {
      continue;
    }
    const raw = aka.slice(PREFIX.length);
    if (!isHandle(raw)) {
      return void 0;
    }
    return raw;
  }
  return null;
};
var getAtprotoServiceEndpoint = (doc, predicate) => {
  const services = doc.service;
  if (!services) {
    return;
  }
  for (let idx = 0, len = services.length; idx < len; idx++) {
    const { id, type, serviceEndpoint } = services[idx];
    if (id !== predicate.id && id !== doc.id + predicate.id) {
      continue;
    }
    if (predicate.type !== void 0) {
      if (Array.isArray(type)) {
        if (!type.includes(predicate.type)) {
          continue;
        }
      } else {
        if (type !== predicate.type) {
          continue;
        }
      }
    }
    if (typeof serviceEndpoint !== "string" || !isAtprotoServiceEndpoint(serviceEndpoint)) {
      continue;
    }
    return serviceEndpoint;
  }
};
var getPdsEndpoint = (doc) => {
  return getAtprotoServiceEndpoint(doc, {
    id: "#atproto_pds",
    type: "AtprotoPersonalDataServer"
  });
};

// node_modules/@atcute/identity/dist/methods/plc.js
var PLC_DID_RE = /^did:plc:([a-z2-7]{24})$/;
var isPlcDid = (input) => {
  return typeof input === "string" && input.length === 32 && PLC_DID_RE.test(input);
};

// node_modules/@atcute/identity/dist/methods/web.js
var ATPROTO_WEB_DID_RE = /^did:web:([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*(?:\.[a-zA-Z]{2,})|localhost(?:%3[aA]\d+)?)$/;
var isAtprotoWebDid = (input) => {
  return typeof input === "string" && input.length >= 12 && ATPROTO_WEB_DID_RE.test(input);
};
var webDidToDocumentUrl = (did) => {
  const [host, ...paths] = did.slice(8).split(":").map(decodeURIComponent);
  let pathname = "/" + paths.join("/");
  if (pathname === "/") {
    pathname = `/.well-known/did.json`;
  } else {
    pathname += `/did.json`;
  }
  const url = new URL(`https://${host}${pathname}`);
  if (url.hostname === "localhost") {
    url.protocol = "http:";
  }
  return url;
};

// node_modules/@atcute/identity/dist/did.js
var isAtprotoDid = (input) => {
  return isPlcDid(input) || isAtprotoWebDid(input);
};
var extractDidMethod = (did) => {
  const isep = did.indexOf(":", 4);
  const method = did.slice(4, isep);
  return method;
};

// node_modules/@atcute/identity-resolver/dist/errors.js
var DidDocumentResolutionError = class extends Error {
  name = "DidResolutionError";
};
var UnsupportedDidMethodError = class extends DidDocumentResolutionError {
  name = "UnsupportedDidMethodError";
  did;
  constructor(did) {
    super(`unsupported did method; did=${did}`);
    this.did = did;
  }
};
var DocumentNotFoundError = class extends DidDocumentResolutionError {
  name = "DocumentNotFoundError";
  did;
  constructor(did) {
    super(`did document not found; did=${did}`);
    this.did = did;
  }
};
var FailedDocumentResolutionError = class extends DidDocumentResolutionError {
  name = "FailedDocumentResolutionError";
  did;
  constructor(did, options) {
    super(`failed to resolve did document; did=${did}`, options);
    this.did = did;
  }
};
var HandleResolutionError = class extends Error {
  name = "HandleResolutionError";
};
var DidNotFoundError = class extends HandleResolutionError {
  name = "DidNotFoundError";
  handle;
  constructor(handle) {
    super(`handle returned no did; handle=${handle}`);
    this.handle = handle;
  }
};
var FailedHandleResolutionError = class extends HandleResolutionError {
  name = "FailedHandleResolutionError";
  handle;
  constructor(handle, options) {
    super(`failed to resolve handle; handle=${handle}`, options);
    this.handle = handle;
  }
};
var ActorResolutionError = class extends Error {
  name = "ActorResolutionError";
};

// node_modules/@atcute/identity-resolver/dist/actor/local.js
var LocalActorResolver = class {
  handleResolver;
  didDocumentResolver;
  constructor(options) {
    this.handleResolver = options.handleResolver;
    this.didDocumentResolver = options.didDocumentResolver;
  }
  async resolve(actor, options) {
    const identifierIsDid = isDid(actor);
    let did;
    if (identifierIsDid) {
      did = actor;
    } else {
      try {
        did = await this.handleResolver.resolve(actor, options);
      } catch (err) {
        throw new ActorResolutionError(`failed to resolve handle`, { cause: err });
      }
    }
    let doc;
    try {
      doc = await this.didDocumentResolver.resolve(did, options);
    } catch (err) {
      throw new ActorResolutionError(`failed to resolve did document`, { cause: err });
    }
    const pds = getPdsEndpoint(doc);
    if (!pds) {
      throw new ActorResolutionError(`missing pds endpoint`);
    }
    let handle = "handle.invalid";
    if (identifierIsDid) {
      const writtenHandle = getAtprotoHandle(doc);
      if (writtenHandle) {
        try {
          const resolved = await this.handleResolver.resolve(writtenHandle, options);
          if (resolved === did) {
            handle = writtenHandle;
          }
        } catch {
        }
      }
    } else if (getAtprotoHandle(doc) === actor) {
      handle = actor;
    }
    return {
      did,
      handle,
      pds: new URL(pds).href
    };
  }
};

// node_modules/@atcute/identity-resolver/dist/did/composite.js
var CompositeDidDocumentResolver = class {
  #methods;
  constructor({ methods }) {
    this.#methods = new Map(Object.entries(methods));
  }
  async resolve(did, options) {
    const method = extractDidMethod(did);
    const resolver2 = this.#methods.get(method);
    if (resolver2 === void 0) {
      throw new UnsupportedDidMethodError(did);
    }
    return await resolver2.resolve(did, options);
  }
};

// node_modules/@atcute/util-fetch/dist/pipeline.js
function pipe2(...pipeline) {
  return pipeline.reduce(pipeTwo);
}
var pipeTwo = (first, second) => {
  return (input) => first(input).then(second);
};

// node_modules/@atcute/util-fetch/dist/errors.js
var FetchResponseError2 = class extends Error {
  name = "FetchResponseError";
};
var FailedResponseError = class extends FetchResponseError2 {
  name = "FailedResponseError";
  response;
  constructor(response2) {
    super(`got http ${response2.status}`);
    this.response = response2;
  }
  get status() {
    return this.response.status;
  }
};
var ImproperContentTypeError = class extends FetchResponseError2 {
  name = "ImproperContentTypeError";
  contentType;
  constructor(contentType, reason) {
    super(reason);
    this.contentType = contentType;
  }
};
var ImproperContentLengthError = class extends FetchResponseError2 {
  name = "ImproperContentLengthError";
  expectedSize;
  actualSize;
  constructor(expectedSize, actualSize, reason) {
    super(reason);
    this.expectedSize = expectedSize;
    this.actualSize = actualSize;
  }
};
var ImproperResponseError = class extends FetchResponseError2 {
  name = "ImproperResponseError";
};

// node_modules/@atcute/util-fetch/dist/streams/size-limit.js
var SizeLimitStream = class extends TransformStream {
  constructor(maxSize) {
    let bytesRead = 0;
    super({
      transform(chunk, controller) {
        bytesRead += chunk.length;
        if (bytesRead > maxSize) {
          controller.error(new ImproperContentLengthError(maxSize, bytesRead, `response content-length too large`));
          return;
        }
        controller.enqueue(chunk);
      }
    });
  }
};

// node_modules/@atcute/util-fetch/dist/transformers.js
var isResponseOk = async (response2) => {
  if (response2.ok) {
    return response2;
  }
  throw new FailedResponseError(response2);
};
var parseResponseAsJson = (typeRegex, maxSize) => async (response2) => {
  await assertContentType(response2, typeRegex);
  const text = await readResponse(response2, maxSize);
  try {
    const json = JSON.parse(text);
    return { response: response2, json };
  } catch (error) {
    throw new ImproperResponseError(`unexpected json data`, { cause: error });
  }
};
var validateJsonWith = (schema) => async (parsed) => {
  const json = parse(schema, parsed.json);
  return { response: parsed.response, json };
};
var assertContentType = async (response2, typeRegex) => {
  const type = response2.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type === void 0) {
    if (response2.body) {
      await response2.body.cancel();
    }
    throw new ImproperContentTypeError(null, `missing response content-type`);
  }
  if (!typeRegex.test(type)) {
    if (response2.body) {
      await response2.body.cancel();
    }
    throw new ImproperContentTypeError(type, `unexpected response content-type`);
  }
};
var assertContentLength = (response2, maxSize) => {
  const rawSize = response2.headers.get("content-length");
  if (rawSize !== null) {
    const size = Number(rawSize);
    if (!/^\d+$/.test(rawSize) || !Number.isSafeInteger(size)) {
      response2.body?.cancel();
      throw new ImproperContentLengthError(maxSize, null, `invalid response content-length`);
    }
    if (size > maxSize) {
      response2.body?.cancel();
      throw new ImproperContentLengthError(maxSize, size, `response content-length too large`);
    }
  }
};
var readResponse = async (response2, maxSize) => {
  assertContentLength(response2, maxSize);
  if (response2.body === null) {
    return "";
  }
  const stream = response2.body.pipeThrough(new SizeLimitStream(maxSize)).pipeThrough(new TextDecoderStream());
  let text = "";
  for await (const chunk of createStreamIterator(stream)) {
    text += chunk;
  }
  return text;
};
var createStreamIterator = Symbol.asyncIterator in ReadableStream.prototype ? (stream) => stream[Symbol.asyncIterator]() : (stream) => {
  const reader = stream.getReader();
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      return reader.read();
    },
    async return() {
      await reader.cancel();
      return { done: true, value: void 0 };
    },
    async throw(error) {
      await reader.cancel(error);
      return { done: true, value: void 0 };
    }
  };
};

// node_modules/@atcute/identity-resolver/dist/did/utils.js
var fetchDocHandler = pipe2(isResponseOk, parseResponseAsJson(/^application\/(?:did\+json|did\+ld\+json|json)$/, 20 * 1024), validateJsonWith(typedefs_exports.didDocument));

// node_modules/@atcute/identity-resolver/dist/did/methods/plc.js
var PlcDidDocumentResolver = class {
  apiUrl;
  #fetch;
  constructor({ apiUrl = "https://plc.directory", fetch: fetchThis = fetch } = {}) {
    this.apiUrl = apiUrl;
    this.#fetch = fetchThis;
  }
  async resolve(did, options) {
    if (!did.startsWith("did:plc:")) {
      throw new UnsupportedDidMethodError(did);
    }
    let json;
    try {
      const url = new URL(`/${encodeURIComponent(did)}`, this.apiUrl);
      const response2 = await (0, this.#fetch)(url, {
        signal: options?.signal,
        cache: options?.noCache ? "no-cache" : void 0,
        redirect: "manual",
        headers: { accept: "application/did+ld+json,application/did+json,application/json" }
      });
      if (response2.status >= 300 && response2.status < 400) {
        throw new TypeError(`unexpected redirect`);
      }
      const handled = await fetchDocHandler(response2);
      json = handled.json;
    } catch (cause) {
      if (cause instanceof FailedResponseError && cause.status === 404) {
        throw new DocumentNotFoundError(did);
      }
      throw new FailedDocumentResolutionError(did, { cause });
    }
    return json;
  }
};

// node_modules/@atcute/identity-resolver/dist/did/methods/web.js
var WebDidDocumentResolver = class {
  #fetch;
  constructor({ fetch: fetchThis = fetch } = {}) {
    this.#fetch = fetchThis;
  }
  async resolve(did, options) {
    if (!did.startsWith("did:web:")) {
      throw new UnsupportedDidMethodError(did);
    }
    let json;
    try {
      const url = webDidToDocumentUrl(did);
      const response2 = await (0, this.#fetch)(url, {
        signal: options?.signal,
        cache: options?.noCache ? "no-cache" : void 0,
        redirect: "manual",
        headers: { accept: "application/did+ld+json,application/did+json,application/json" }
      });
      if (response2.status >= 300 && response2.status < 400) {
        throw new TypeError(`unexpected redirect`);
      }
      const handled = await fetchDocHandler(response2);
      json = handled.json;
    } catch (cause) {
      if (cause instanceof FailedResponseError && cause.status === 404) {
        throw new DocumentNotFoundError(did);
      }
      throw new FailedDocumentResolutionError(did, { cause });
    }
    return json;
  }
};

// node_modules/@atcute/identity-resolver/dist/handle/methods/xrpc.js
var response = looseObject({
  did: custom(isAtprotoDid)
});
var fetchXrpcHandler = pipe2(isResponseOk, parseResponseAsJson(/^application\/json$/, 4 * 1024), validateJsonWith(response));
var XrpcHandleResolver = class {
  serviceUrl;
  #fetch;
  constructor({ serviceUrl, fetch: fetchThis = fetch }) {
    this.serviceUrl = serviceUrl;
    this.#fetch = fetchThis;
  }
  async resolve(handle, options) {
    let json;
    try {
      const url = new URL(`/xrpc/com.atproto.identity.resolveHandle`, this.serviceUrl);
      url.searchParams.set("handle", handle);
      const response2 = await (0, this.#fetch)(url, {
        signal: options?.signal,
        cache: options?.noCache ? "no-cache" : void 0,
        headers: { accept: "application/json" }
      });
      const handled = await fetchXrpcHandler(response2);
      json = handled.json;
    } catch (cause) {
      if (cause instanceof FailedResponseError && cause.status === 400) {
        throw new DidNotFoundError(handle);
      }
      throw new FailedHandleResolutionError(handle, { cause });
    }
    return json.did;
  }
};

// entry.js
var resolver = null;
function configure({ clientId, redirectUri, plc, handles }) {
  resolver = new LocalActorResolver({
    handleResolver: new XrpcHandleResolver({ serviceUrl: handles }),
    didDocumentResolver: new CompositeDidDocumentResolver({
      methods: { plc: new PlcDidDocumentResolver({ apiUrl: plc }), web: new WebDidDocumentResolver() }
    })
  });
  configureOAuth({ metadata: { client_id: clientId, redirect_uri: redirectUri }, identityResolver: resolver, storageName: "mira-seminars-oauth" });
}
async function resolveActor(identifier) {
  const a = await resolver.resolve(identifier);
  return { did: a.did, handle: a.handle, pds: a.pds };
}
async function signInUrl(identifier, narrow, broad, state) {
  try {
    return { url: await createAuthorizationUrl({ target: { type: "account", identifier }, scope: narrow, state }), broad: false };
  } catch (e) {
    if (!(e instanceof OAuthResponseError && e.error === "invalid_scope")) throw e;
  }
  return { url: await createAuthorizationUrl({ target: { type: "account", identifier }, scope: broad, state }), broad: true };
}
async function finishSignIn() {
  const hash = location.hash.slice(1);
  if (!/(^|&)state=/.test(hash) || !/(^|&)(code|error)=/.test(hash)) return null;
  const params = new URLSearchParams(hash);
  history.replaceState(null, "", location.pathname + location.search);
  if (params.get("error")) {
    const err = new Error(params.get("error_description") || params.get("error"));
    err.code = params.get("error");
    throw err;
  }
  const { session, state } = await finalizeAuthorization(params);
  return { did: session.info.sub, pds: session.info.aud, scope: session.token.scope, agent: new OAuthUserAgent(session), state };
}
async function call(agent, method, init) {
  const res = await agent.handle(`/xrpc/${method}`, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data && data.message || `The account’s server answered ${res.status}.`);
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }
  return data;
}
var post = (agent, method, input) => call(agent, method, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
async function putRecord(signedIn, collection, record2, rkey) {
  const input = { repo: signedIn.did, collection, record: record2 };
  if (rkey) return post(signedIn.agent, "com.atproto.repo.putRecord", { ...input, rkey });
  return post(signedIn.agent, "com.atproto.repo.createRecord", input);
}
async function serviceAuth(signedIn, aud, lxm, exp) {
  const q = new URLSearchParams({ aud, lxm, exp: String(exp) });
  const data = await call(signedIn.agent, `com.atproto.server.getServiceAuth?${q}`, { method: "GET" });
  if (!data || typeof data.token !== "string") throw new Error("The account’s server sent no token.");
  return data.token;
}
async function signOut(signedIn) {
  try {
    await signedIn.agent.signOut();
  } catch {
    deleteStoredSession(signedIn.did);
  }
}
export {
  configure,
  finishSignIn,
  putRecord,
  resolveActor,
  serviceAuth,
  signInUrl,
  signOut
};
