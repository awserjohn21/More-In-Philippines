#!/usr/bin/env node
// TLS-enabled y-websocket server with JWT authentication and session-based authorization.
// Plain HTTP bin/server.js has no TLS support.
//
// This process serves the room's collaborative documents and in-room chat. It had no
// authentication of any kind until now: no token, no origin check, no room validation,
// bound to 0.0.0.0. Because `rooms.room_id` is a foreign key to `users.id`, room ids are
// sequential integers, and the doc name is taken verbatim from the client-supplied URL --
// so anyone who could reach this port could enumerate rooms and read every lawyer's
// privileged session documents.
//
// Policy lives in the Rust backend (`GET /api/rooms/{id}/access`), not here, so there is
// exactly one implementation shared with the presence socket. This process only verifies
// the token signature locally and asks.
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
// Load webrtc/.env the way the other two dev servers already do — Vite reads it natively and
// the Rust backend calls dotenv() in main.rs. This process was the only one relying on the
// shell to have JWT_SECRET exported, so `npm run dev` in a fresh shell started Vite and PeerJS
// and silently lost this one to the `process.exit(1)` below, leaving a stack that looks healthy
// with no document sync behind it. Resolved from __dirname so the cwd doesn't matter; real
// environment variables still win, so `JWT_SECRET=... npm run yjs` keeps overriding the file.
require('dotenv').config({ path: path.join(__dirname, '.env') });
const crypto = require('crypto');
const WebSocket = require('ws');
const decoding = require('lib0/dist/decoding.cjs');
const syncProtocol = require('y-protocols/dist/sync.cjs');
const { setupWSConnection, docs } = require('y-websocket/bin/utils');
const { parseDocName, docsOfEndedSessions } = require('./session-gate.cjs');

const host = process.env.HOST || '0.0.0.0';
const port = parseInt(process.env.PORT || '1234', 10);
const apiUrl = (process.env.API_URL || 'https://localhost:6969').replace(/\/+$/, '');

// Mirrors the Rust backend's USE_HTTPS toggle: local dev terminates TLS itself (default,
// unchanged behavior), but behind a reverse proxy that already terminates TLS (e.g. Caddy),
// this process should speak plain HTTP/WS on its internal port instead. Only read the cert
// files when they're actually needed, same fix as vite.config.ts -- a deploy that sets
// USE_HTTPS=false must never depend on local mkcert files being present.
const useHttps = (process.env.USE_HTTPS ?? 'true') !== 'false';
const certFile = process.env.SSL_CERT || './localhost+2.pem';
const keyFile = process.env.SSL_KEY || './localhost+2-key.pem';

// The backend speaks TLS with an mkcert certificate in local dev, and Node -- unlike a browser
// the developer already clicked through -- rejects it. `resolveAccess` fails closed, so the
// policy lookup throwing meant every CLIENT was denied while the HOST sailed through, because the
// host path then short-circuited on `roomId === userId` and never called the backend at all. The
// symptom is a room where the lawyer connects and the client sits at "Connecting...", reported
// as "far side sent no candidates -- a signaling failure, not a NAT one".
//
// Two things this deliberately does NOT do, both of which an earlier version got wrong:
//
//   * It does not test the URL with `startsWith`. `https://localhost.attacker.example` begins
//     with `https://localhost`, so a prefix test is an allowlist bypass, not an allowlist. The
//     hostname is parsed and compared exactly.
//   * It does not set NODE_TLS_REJECT_UNAUTHORIZED. That is process-wide and would disable
//     certificate checking for every outbound connection this process ever makes. The relaxed
//     agent below is handed to the one backend request and nothing else.
//
// A deployment sets API_URL to http://backend:6969 (plain HTTP inside the compose network,
// Caddy terminates TLS at the edge), so none of this is reachable there.
const apiIsLoopbackTls = (() => {
  try {
    const u = new URL(apiUrl);
    return u.protocol === 'https:' && ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname);
  } catch {
    return false;
  }
})();

/** Relaxed ONLY for the loopback dev backend; undefined everywhere else, so the default
 *  verifying agent is used. */
const policyAgent = apiIsLoopbackTls ? new https.Agent({ rejectUnauthorized: false }) : undefined;

if (apiIsLoopbackTls) {
  console.warn(
    `[yjs] ${apiUrl} is loopback over TLS -- accepting its self-signed certificate for the ` +
      'room-policy call only. Local development; a remote https:// API_URL gets no exemption.',
  );
}

/**
 * GET returning { ok, status, body }, so the policy call can carry `policyAgent`.
 *
 * Node's global fetch takes no `agent`, and the alternative -- a process-wide TLS escape
 * hatch -- is exactly what must not happen here. Hand-rolled for the same reason verifyToken
 * above is: one small request shape, against pulling in a dependency.
 */
function getJson(url, { headers, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      { method: 'GET', headers, agent: u.protocol === 'https:' ? policyAgent : undefined },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () =>
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            json: () => JSON.parse(body),
          }),
        );
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timed out after ${timeoutMs}ms`)));
    req.on('error', reject);
    req.end();
  });
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  // Fail loud rather than starting and rejecting every connection with an opaque 401,
  // which is miserable to debug from the browser side.
  console.error('[yjs] JWT_SECRET is not set. Refusing to start.');
  process.exit(1);
}

// ── JWT (HS256) ──────────────────────────────────────────────────────────────
// Hand-rolled rather than pulling in `jsonwebtoken`: HS256 verification is a dozen lines
// of node:crypto, and because we compute the HMAC ourselves and never consult the token's
// own `alg` header, algorithm-confusion attacks are structurally impossible here.

/** Verifies an HS256 access token and returns its claims, or null. */
/** `verifyToken` returns one of these instead of a bare null, so a 401 can say which of its
 *  six failure modes fired -- they need very different fixes, and one shared message sent
 *  operators hunting a network fault when the real cause was a stale token or a mismatched
 *  secret. */
const reject = (reason) => ({ claims: null, reason });

const verifyToken = (token) => {
  const parts = token.split('.');
  if (parts.length !== 3) return reject('malformed (not three dot-separated segments)');

  const expected = Buffer.from(
    crypto.createHmac('sha256', jwtSecret).update(`${parts[0]}.${parts[1]}`).digest('base64url'),
  );
  const actual = Buffer.from(parts[2]);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    // Overwhelmingly means this process and the backend disagree about JWT_SECRET, which is
    // worth saying outright -- it is otherwise indistinguishable from a forged token, and an
    // operator chasing a mismatched .env gets no hint at all.
    return reject('signature does not verify (JWT_SECRET mismatch with the backend?)');
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch {
    return reject('payload is not JSON');
  }
  if (claims.token_type !== 'access') {
    return reject(`token_type is "${claims.token_type}", expected "access"`);
  }
  // 30s of leeway: this process and the Rust backend may sit on different hosts, and a
  // 5-minute token leaves no room for clock skew.
  if (typeof claims.exp !== 'number') return reject('no expiry claim');
  if (claims.exp * 1000 + 30_000 <= Date.now()) {
    // The ordinary one: access tokens live ~5 minutes, so a tab that sat idle, or a client
    // that connected while the backend was still starting and could not refresh, lands here.
    // Both recover on their own once a refresh succeeds -- a burst of these during startup is
    // not a fault.
    const agoSecs = Math.round((Date.now() - claims.exp * 1000) / 1000);
    return reject(`expired ${agoSecs}s ago (client should refresh and retry)`);
  }
  if (!Number.isInteger(claims.user_id)) return reject('no usable user_id claim');
  return { claims, reason: null };
};

// Doc names are `<roomId>-<epoch>` (chat, the shared editor, the document list) or
// `<roomId>-<epoch>-doc|updoc-<n>` (one session document); see session-gate.cjs.
//
// The epoch is a permission, not just a namespace. A lawyer's room is reused by every client and
// the next client's booking opens before the previous session ends, so treating the epoch as a
// label let that client open the live session, or pre-open a future one and wait (audit H-04).
// A document opens only for the session the backend says the room is on now.

/**
 * Whether a non-host participant may write to this doc.
 *
 * Write permission is per DOCUMENT, not per connection. It was per connection, which was
 * far too broad: the room doc `<room>-<epoch>` carries the session chat, the document list
 * AND the co-edited shared editor, so blanket read-only silently dropped every client's
 * chat message and every client keystroke in the shared editor.
 *
 * Read-only still applies where it was actually aimed — `-doc-<n>`, a lawyer-authored
 * document body, which is exactly what `canAuthor` renders read-only in the UI.
 * `-updoc-<n>` is a document a participant uploaded themselves, so they may write it.
 */
const participantMayWrite = (docName) => !/-doc-\d+$/.test(docName);

// ── Authorization, delegated to the Rust policy ──────────────────────────────
// Also bounds how long a socket outlives the end of its session: the re-check below reads
// through this cache.
const ALLOW_TTL_MS = 30_000;
// Denials expire faster: a denied client reconnects every ~2.5s forever, so caching
// protects the backend, but a client whose booking window just opened should not wait a
// full minute to get in.
// 2 s, not 15: a walk-in client or guest is refused until the lawyer admits them, and a longer
// "no" kept them stuck at reconnecting well after they were let in.
const DENY_TTL_MS = 2_000;
const policyCache = new Map(); // `${userId}:${roomId}` -> { policy, expiresAt }

/**
 * Resolves { access: 'host' | 'participant' | 'none', epoch, broken }. Fails closed on any error.
 *
 * The lawyer is asked about too: the session number comes from the backend, and a host opening
 * an ended session's document must be refused like anyone else.
 *
 * `broken` marks a lookup that could not run, as opposed to a "no". An upgrade refuses both; the
 * re-check of open sockets acts only on a real "no", so a backend restart does not cut every
 * call's notes.
 */
const resolveAccess = async (userId, roomId, token, wantedEpoch) => {
  const key = `${userId}:${roomId}`;
  const hit = policyCache.get(key);
  // A cached "yes" names the session it was given for. Asked about another one, it is stale
  // whichever way it differs: kept, it let a reconnect back into a just-ended session and held
  // the lawyer out of the new one until it expired.
  const sameSession = !hit || !Number.isInteger(hit.policy.epoch) || hit.policy.epoch === wantedEpoch;
  // Nor is it current once any connection has shown the room moved past it.
  const ended = hit && Number.isInteger(hit.policy.epoch) && hit.policy.epoch < (roomEpoch.get(roomId) ?? -1);
  if (hit && hit.expiresAt > Date.now() && sameSession && !ended) return hit.policy;

  let policy = { access: 'none', epoch: null, broken: true };
  try {
    const res = await getJson(`${apiUrl}/api/rooms/${roomId}/access`, {
      headers: { Authorization: `Bearer ${token}` },
      timeoutMs: 3000,
    });
    // The endpoint answers 200 for allow *and* deny, so any non-2xx means the policy
    // could not run -- treat it as broken, not as a decision.
    if (res.ok) {
      const body = await res.json();
      if (body && body.allowed === true && Number.isInteger(body.session_epoch)) {
        policy = {
          access: body.role === 'host' ? 'host' : 'participant',
          epoch: body.session_epoch,
          broken: false,
        };
      } else if (body && body.allowed === true) {
        console.error(`[yjs] policy allowed room ${roomId} without a session_epoch`);
      } else {
        policy = { access: 'none', epoch: null, broken: false };
      }
    } else {
      console.error(`[yjs] policy returned ${res.status} for room ${roomId}`);
    }
  } catch (err) {
    console.error(`[yjs] policy lookup failed for room ${roomId}: ${err.message}`);
  }

  policyCache.set(key, {
    policy,
    expiresAt: Date.now() + (policy.access === 'none' ? DENY_TTL_MS : ALLOW_TTL_MS),
  });
  return policy;
};

// ── Ended sessions ───────────────────────────────────────────────────────────
const roomEpoch = new Map(); // roomId -> highest session epoch the backend has reported

/** Closes and destroys every document of a session that has ended: nobody may read it again. */
const dropEndedSessions = (roomId, currentEpoch) => {
  for (const docName of docsOfEndedSessions(docs.keys(), roomId, currentEpoch)) {
    const doc = docs.get(docName);
    docs.delete(docName);
    clearTimeout(evictionTimers.get(docName));
    evictionTimers.delete(docName);
    for (const conn of doc.conns.keys()) conn.close(4003, 'session ended');
    doc.destroy();
    console.log(`[yjs] dropped ${docName}: room ${roomId} is on session ${currentEpoch}`);
  }
};

const learnEpoch = (roomId, policy) => {
  if (!Number.isInteger(policy.epoch) || policy.epoch <= (roomEpoch.get(roomId) ?? -1)) return;
  roomEpoch.set(roomId, policy.epoch);
  dropEndedSessions(roomId, policy.epoch);
};

// Bound the cache in a long-lived process.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of policyCache) if (v.expiresAt <= now) policyCache.delete(k);
}, 60_000).unref();

// ── Read-only enforcement for non-host connections ───────────────────────────
// Mirrors the private constant in y-websocket/bin/utils.js (messageSync = 0).
const MESSAGE_SYNC = 0;

/**
 * Whether a read-only connection may forward this frame.
 *
 * Reads (syncStep1) and awareness/presence are allowed; syncStep2 and updates -- the two
 * frames that mutate the shared document -- are dropped. This is what makes the client's
 * `canAuthor` real enforcement rather than a UI hint: the transport is bidirectional by
 * nature, so hiding the toolbar alone never stopped a modified client from rewriting the
 * lawyer's document.
 */
const allowReadOnly = (data) => {
  const u8 =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  try {
    const decoder = decoding.createDecoder(u8);
    if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return true; // awareness
    const step = decoding.readVarUint(decoder);
    if (step === syncProtocol.messageYjsSyncStep1) return true;
    console.warn(`[yjs] dropped write from read-only connection (syncStep ${step})`);
    return false;
  } catch {
    return false; // malformed
  }
};

/**
 * Wraps the single 'message' listener that setupWSConnection registers.
 *
 * setupWSConnection exposes no hook for filtering inbound messages, and additional
 * `ws.on('message')` listeners cannot cancel each other -- so the listener has to be
 * wrapped as it is registered. Shadowing `ws.on` with an own property for the duration of
 * that one synchronous call does it without patching the library or proxying the socket.
 *
 * Writes are dropped silently rather than closing the connection: the server sends
 * syncStep1 on every connect and y-protocols answers with an unconditional syncStep2, so
 * *every* legitimate read-only client emits one immediately. Closing on it would put every
 * viewer into a reconnect loop.
 */
const withMessageFilter = (ws, fn) => {
  const on = ws.on.bind(ws);
  ws.on = (event, listener) =>
    event === 'message'
      ? on('message', (data, ...rest) => {
          if (allowReadOnly(data)) listener(data, ...rest);
        })
      : on(event, listener);
  try {
    fn();
  } finally {
    delete ws.on; // restore prototype lookup
  }
};

// ── Doc eviction ─────────────────────────────────────────────────────────────
/**
 * How long a doc with no connections is kept before being destroyed, unless its session ends
 * first (`dropEndedSessions`).
 *
 * This is not politeness, it is the document's lifetime. No persistence provider is
 * configured, so the in-memory doc IS the document — evicting it destroys the content.
 *
 * Nothing holds a connection to a session document between uses: the compose sheet is the
 * only writer, and it disconnects on close. A five-minute grace therefore meant a document
 * written early in a consultation was silently empty when downloaded or presented later in
 * that same consultation. The default now spans a realistic session instead.
 *
 * Documents still do not survive a restart of this process.
 */
const EVICT_GRACE_MS = Number(process.env.YJS_EVICT_GRACE_MS ?? 8 * 60 * 60_000);
const evictionTimers = new Map();

// ── Re-checking open sockets ─────────────────────────────────────────────────
// Access was checked only at upgrade, so a socket stayed in its session forever. Each one is
// asked about again while its token is valid. Tokens live ~5 minutes and an expired one would
// read as "broken", so past that a socket is not checked on its own: it goes when its room's
// session ends, which any other connection in the room reveals (`learnEpoch`).
const RECHECK_MS = 30_000;
const connections = new Map(); // ws -> { userId, roomId, epoch, token, exp }
let rechecking = false;

setInterval(async () => {
  if (rechecking) return;
  rechecking = true;
  try {
    for (const [ws, c] of connections) {
      if (c.exp * 1000 <= Date.now()) continue;
      const policy = await resolveAccess(c.userId, c.roomId, c.token, c.epoch);
      learnEpoch(c.roomId, policy);
      if (policy.broken || ws.readyState !== WebSocket.OPEN) continue;
      if (policy.access === 'none' || policy.epoch !== c.epoch) {
        console.warn(`[yjs] closing user ${c.userId} in room ${c.roomId}: no longer in session ${c.epoch}`);
        ws.close(4003, 'not in this session');
      }
    }
  } finally {
    rechecking = false;
  }
}, RECHECK_MS).unref();

// ── Server ───────────────────────────────────────────────────────────────────
const server = useHttps
  ? https.createServer({
      cert: fs.readFileSync(certFile),
      key: fs.readFileSync(keyFile),
    })
  : http.createServer();

// Without a request handler a plain GET is never answered, so the backend's status probe timed
// out and showed video as degraded on every check, while real sockets worked.
server.on('request', (req, res) => {
  res.writeHead(426, { Upgrade: 'websocket', Connection: 'close', 'Content-Length': '0' });
  res.end();
});

const wss = new WebSocket.Server({ noServer: true });

const deny = (socket, status, reason) => {
  console.warn(`[yjs] upgrade denied (${status}): ${reason}`);
  const text = status === 401 ? 'Unauthorized' : 'Forbidden';
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
};

server.on('upgrade', async (req, socket, head) => {
  // The socket sits idle across the await below. Without this, a client that navigates
  // away mid-policy-call raises an unhandled 'error' and takes the process down.
  socket.on('error', () => {});

  const docName = req.url.slice(1).split('?')[0]; // identical to setupWSConnection's default
  const ref = parseDocName(docName);
  if (!ref) return deny(socket, 403, `bad doc name "${docName}"`);
  const { roomId } = ref;

  const token = new URL(req.url, 'https://localhost').searchParams.get('token');
  const verified = token ? verifyToken(token) : reject('no token on the connection');
  const claims = verified.claims;
  if (!claims) return deny(socket, 401, `room ${roomId}: ${verified.reason}`);

  const policy = await resolveAccess(claims.user_id, roomId, token, ref.epoch);
  learnEpoch(roomId, policy);
  const { access } = policy;
  if (access === 'none') {
    return deny(socket, 403, `user ${claims.user_id} not in the session running in room ${roomId}`);
  }
  if (ref.epoch !== policy.epoch) {
    return deny(socket, 403, `"${docName}" is not room ${roomId}'s current session (${policy.epoch})`);
  }
  if (socket.destroyed) return; // client gave up while we were asking

  // Somebody is back before the grace window elapsed — keep the doc.
  const pendingEviction = evictionTimers.get(docName);
  if (pendingEviction) {
    clearTimeout(pendingEviction);
    evictionTimers.delete(docName);
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    // The token is kept only to ask about this socket again; it dies with the socket.
    connections.set(ws, { userId: claims.user_id, roomId, epoch: ref.epoch, token, exp: claims.exp });
    ws.on('close', () => connections.delete(ws));

    if (access === 'host' || participantMayWrite(docName)) {
      setupWSConnection(ws, req, { docName });
    } else {
      withMessageFilter(ws, () => setupWSConnection(ws, req, { docName }));
    }

    // Evict the doc once nobody has been in it for a while. y-websocket only evicts
    // when a `persistence` provider is configured (see closeConn in bin/utils.js) and we
    // configure none, so without this every doc the server has ever opened stays in
    // memory for the lifetime of the process.
    //
    // The grace period is load-bearing, not politeness. With no persistence the doc IS
    // the document — evicting the instant the last connection drops destroys it. Closing
    // the compose sheet drops the only connection, so an immediate evict meant the next
    // download or present opened a fresh empty doc and the draft was simply gone. Same
    // for closing the shared editor, and for any moment all participants are briefly
    // offline, which would also wipe the room chat.
    ws.on('close', () => {
      const doc = docs.get(docName);
      if (!doc || doc.conns.size > 0) return;
      clearTimeout(evictionTimers.get(docName));
      const timer = setTimeout(() => {
        evictionTimers.delete(docName);
        const idle = docs.get(docName);
        // Re-check: someone may have reconnected during the grace window.
        if (idle && idle.conns.size === 0) {
          docs.delete(docName);
          idle.destroy();
          console.log(`[yjs] evicted idle doc ${docName}`);
        }
      }, EVICT_GRACE_MS);
      timer.unref();
      evictionTimers.set(docName, timer);
    });
  });
});

server.listen(port, host, () => {
  const scheme = useHttps ? 'wss' : 'ws';
  console.log(`Yjs ${scheme.toUpperCase()} server running at ${scheme}://${host}:${port}`);
  console.log(`[yjs] auth enabled; policy backend: ${apiUrl} (must be running)`);
});
