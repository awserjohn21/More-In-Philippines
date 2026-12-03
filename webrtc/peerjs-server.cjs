#!/usr/bin/env node
// TLS-enabled PeerJS signaling server with JWT authentication and session-based
// authorization.
//
// Replaces `npx peerjs`, which had no authentication of any kind: no token, no origin
// check, no room validation, bound to 0.0.0.0. The library's own `token` query param is
// only a reconnect identity check (it decides ID_TAKEN), never an authorization one, and
// `--key` is a single static string shared by every client. So anyone who could reach this
// port could register a peer and place calls into a consultation.
//
// This is the same hole `yjs-server.cjs` documents and closes, so this file deliberately
// mirrors it rather than inventing a second pattern: same hand-rolled HS256 verification,
// same `GET /api/rooms/{id}/access` delegation, same two-tier policy cache, same
// deny-and-destroy shape. Policy lives in the Rust backend; this process verifies the
// signature locally and asks.
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
// Same reasoning as yjs-server.cjs: load webrtc/.env from __dirname so cwd doesn't matter,
// and real environment variables still win.
require('dotenv').config({ path: path.join(__dirname, '.env') });
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { ExpressPeerServer } = require('peer');
const { parsePeerId } = require('./session-gate.cjs');

const host = process.env.HOST || '0.0.0.0';
const port = parseInt(process.env.PEER_PORT || '9000', 10);
// Mirrors yjs-server.cjs and the Rust backend's USE_HTTPS toggle: local dev terminates TLS
// itself (default, unchanged), but behind Caddy this process speaks plain HTTP on its internal
// port. Certs are read only when actually needed -- a deploy with USE_HTTPS=false must never
// depend on local mkcert files existing.
const useHttps = (process.env.USE_HTTPS ?? 'true') !== 'false';
const certFile = process.env.SSL_CERT || './localhost+2.pem';
const keyFile = process.env.SSL_KEY || './localhost+2-key.pem';
const apiUrl = (process.env.API_URL || 'https://localhost:6969').replace(/\/+$/, '');
const peerPath = process.env.PEER_PATH || '/peerjs';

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
    `[peerjs] ${apiUrl} is loopback over TLS -- accepting its self-signed certificate for the ` +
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
  console.error('[peerjs] JWT_SECRET is not set. Refusing to start.');
  process.exit(1);
}

// ── JWT (HS256) ──────────────────────────────────────────────────────────────
// Hand-rolled rather than pulling in `jsonwebtoken`, and identical to yjs-server.cjs:
// because we compute the HMAC ourselves and never consult the token's own `alg` header,
// algorithm-confusion attacks are structurally impossible here.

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
  // 30s of leeway, matching yjs-server.cjs: this process and the Rust backend may sit on
  // different hosts, and a 5-minute token leaves no room for clock skew.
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

// ── Peer ids ─────────────────────────────────────────────────────────────────
// Peer ids are `<roomId>-<epoch>-<uuid>`, mirroring the Yjs doc-name convention (see
// session-gate.cjs). A bare uuid -- what this client sent before authentication existed --
// carries no room, so the server would have nothing to authorize against. The room id is not a
// secret among participants (it is the lawyer's own user id, already visible in the room).
//
// The epoch is a permission, exactly as in yjs-server.cjs: a peer registers only for the session
// the room is on now, so the next client's open booking cannot reach the previous client's call.

// ── Policy (delegated to the Rust backend) ───────────────────────────────────
const ALLOW_TTL_MS = 60_000;
// Denials expire faster: a denied client reconnects on a backoff forever, so caching
// protects the backend, but a client whose booking window just opened should not wait a
// full minute to get in.
// 2 s, not 15: a walk-in client or guest is refused until the lawyer admits them, and a longer
// "no" kept them stuck at reconnecting well after they were let in.
const DENY_TTL_MS = 2_000;
const policyCache = new Map(); // `${userId}:${roomId}` -> { policy, expiresAt }
const roomEpoch = new Map(); // roomId -> highest session epoch the backend has reported

/**
 * Resolves { access: 'host' | 'participant' | 'none', epoch }. Fails closed on any error.
 *
 * The lawyer is asked about too: the session number comes from the backend.
 */
const resolveAccess = async (userId, roomId, token, wantedEpoch) => {
  const key = `${userId}:${roomId}`;
  const hit = policyCache.get(key);
  // A cached "yes" names the session it was given for; asked about another, it is stale. Kept, it
  // refused the lawyer's video link into the next session until the cache expired.
  const sameSession = !hit || !Number.isInteger(hit.policy.epoch) || hit.policy.epoch === wantedEpoch;
  // Nor is it current once any connection has shown the room moved past it.
  const ended = hit && Number.isInteger(hit.policy.epoch) && hit.policy.epoch < (roomEpoch.get(roomId) ?? -1);
  if (hit && hit.expiresAt > Date.now() && sameSession && !ended) return hit.policy;

  let policy = { access: 'none', epoch: null };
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
        policy = { access: body.role === 'host' ? 'host' : 'participant', epoch: body.session_epoch };
      } else if (body && body.allowed === true) {
        console.error(`[peerjs] policy allowed room ${roomId} without a session_epoch`);
      }
    } else {
      console.error(`[peerjs] policy returned ${res.status} for room ${roomId}`);
    }
  } catch (err) {
    console.error(`[peerjs] policy lookup failed for room ${roomId}: ${err.message}`);
  }

  if (Number.isInteger(policy.epoch) && policy.epoch > (roomEpoch.get(roomId) ?? -1)) {
    roomEpoch.set(roomId, policy.epoch);
  }
  policyCache.set(key, {
    policy,
    expiresAt: Date.now() + (policy.access === 'none' ? DENY_TTL_MS : ALLOW_TTL_MS),
  });
  return policy;
};

// Bound the cache in a long-lived process.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of policyCache) {
    if (entry.expiresAt <= now) policyCache.delete(key);
  }
}, 60_000).unref();

// ── Server ───────────────────────────────────────────────────────────────────
const app = express();
const server = useHttps
  ? https.createServer(
      { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) },
      app,
    )
  : http.createServer(app);

/**
 * `noServer: true` is the whole trick. `peer` otherwise passes `{ server }` straight to
 * `ws`, which attaches its own 'upgrade' listener and would accept the socket before any
 * of our checks ran. `createWebSocketServer` is the library's injection point; taking it
 * over means every upgrade goes through the handler below first.
 */
let peerWss = null;
const peerServer = ExpressPeerServer(server, {
  path: '/',
  createWebSocketServer: (options) => {
    peerWss = new WebSocketServer({ path: options.path, noServer: true });
    return peerWss;
  },
});
app.use(peerPath, peerServer);

const deny = (socket, status, reason) => {
  console.warn(`[peerjs] upgrade denied (${status}): ${reason}`);
  const text = status === 401 ? 'Unauthorized' : 'Forbidden';
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
};

server.on('upgrade', async (req, socket, head) => {
  // The socket sits idle across the await below. Without this, a client that navigates
  // away mid-policy-call raises an unhandled 'error' and takes the process down — the
  // same crash yjs-server.cjs guards against.
  socket.on('error', () => {});

  const url = new URL(req.url, 'https://localhost');
  const id = url.searchParams.get('id');
  const ref = parsePeerId(id);
  if (!ref) return deny(socket, 403, `bad peer id "${id}"`);
  const { roomId } = ref;

  // The access token rides in `token` because the PeerJS client sends no other
  // caller-controlled parameter on the handshake.
  const token = url.searchParams.get('token');
  const verified = token ? verifyToken(token) : reject('no token on the connection');
  const claims = verified.claims;
  if (!claims) return deny(socket, 401, `room ${roomId}: ${verified.reason}`);

  const policy = await resolveAccess(claims.user_id, roomId, token, ref.epoch);
  if (policy.access === 'none') {
    return deny(socket, 403, `user ${claims.user_id} not in the session running in room ${roomId}`);
  }
  if (ref.epoch !== policy.epoch) {
    return deny(socket, 403, `peer "${id}" is not room ${roomId}'s current session (${policy.epoch})`);
  }
  if (socket.destroyed) return; // client gave up while we were asking

  // Swap the JWT out before `peer` sees it. The library stores `token` as the client's
  // reconnect identity and compares it on any later connection reusing the same peer id —
  // so a refreshed JWT would read as ID_TAKEN. It would also park a live credential in the
  // realm's in-memory client registry for the life of the process. The uuid segment is
  // stable for this peer id and serves the library's purpose exactly as well.
  url.searchParams.set('token', id.slice(id.lastIndexOf('-') + 1));
  req.url = `${url.pathname}${url.search}`;

  peerWss.handleUpgrade(req, socket, head, (ws) => {
    peerWss.emit('connection', ws, req);
  });
});

server.listen(port, host, () => {
  const scheme = useHttps ? 'wss' : 'ws';
  console.log(`[peerjs] authenticated signaling server on ${scheme}://${host}:${port}${peerPath}`);
});
