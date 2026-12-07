#!/usr/bin/env node
// Shows a live video call's people and links on a page on this computer, fed by the piped log.
// If it fails, the page never loads, stays on "Waiting for call lines", or stops updating. This
// runs when the user pipes the raw call log into npm run conn-monitor and opens the page.
//
//   scripts/audio-health-logs.sh live --raw --server prod | npm run conn-monitor
//
// Names arrive in these lines, so the server answers only on 127.0.0.1, only to a localhost Host
// header (a page elsewhere cannot DNS-rebind onto it), and never writes anything to disk.

import http from 'node:http';
import readline from 'node:readline';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseLine } from './parse.mjs';
import { createState, apply, snapshot } from './state.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const FILES = {
  '/': { path: here('./public/index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { path: here('./public/app.js'), type: 'text/javascript; charset=utf-8' },
  '/export.mjs': { path: here('./export.mjs'), type: 'text/javascript; charset=utf-8' },
};
const CSP = "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const THROTTLE_MS = 300;
const HEARTBEAT_MS = 25_000;

const state = createState();
const clients = new Set();
let timer = null;

const frame = () => `event: snapshot\ndata: ${JSON.stringify(snapshot(state))}\n\n`;

function broadcast() {
  timer = null;
  const f = frame();
  for (const res of clients) res.write(f);
}

function schedule() {
  timer ??= setTimeout(broadcast, THROTTLE_MS);
}

function localHost(header, port) {
  return [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(header || '').toLowerCase());
}

const server = http.createServer((req, res) => {
  const port = server.address().port;
  if (!localHost(req.headers.host, port)) {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('Open this page at http://127.0.0.1:' + port + '\n');
    return;
  }
  const path = new URL(req.url, 'http://x').pathname;
  if (req.method === 'GET' && path === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.write(': connected\n\n' + frame());
    const ping = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    clients.add(res);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }
  const file = req.method === 'GET' ? FILES[path] : undefined;
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found\n');
    return;
  }
  // Read on every request so an edited page shows on reload without a restart.
  res.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' });
  res.end(readFileSync(file.path));
});

server.on('error', (err) => {
  const port = process.env.PORT || 4646;
  console.error(err.code === 'EADDRINUSE'
    ? `conn-monitor: port ${port} is in use. Set another, e.g. PORT=4647 npm run conn-monitor`
    : `conn-monitor: ${err.message} (PORT=${port})`);
  process.exit(1);
});

server.listen(Number(process.env.PORT ?? 4646), '127.0.0.1', () => {
  console.error(`conn-monitor: open http://127.0.0.1:${server.address().port}`);
  if (process.stdin.isTTY) {
    console.error('conn-monitor: waiting for log lines on stdin; pipe in scripts/audio-health-logs.sh live --raw');
  }
});

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const e = parseLine(line);
  if (!e) return;
  apply(state, e);
  schedule();
});
rl.on('close', () => {
  state.input = 'ended';
  clearTimeout(timer);
  broadcast();
  console.error('conn-monitor: input ended; the page keeps the last state (Ctrl-C to quit)');
});
