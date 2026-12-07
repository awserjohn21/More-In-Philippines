// Checks the call monitor's local web server: loopback only, its few files, and the live feed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import * as F from './fixtures.mjs';

const MAIN = fileURLToPath(new URL('../conn-monitor.mjs', import.meta.url));

function start(env = {}) {
  const child = spawn(process.execPath, [MAIN], { env: { ...process.env, PORT: '0', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  const url = new Promise((resolve, reject) => {
    child.stderr.on('data', (d) => {
      err += d;
      const m = /http:\/\/(127\.0\.0\.1):(\d+)/.exec(err);
      if (m) resolve({ host: m[1], port: Number(m[2]) });
    });
    child.on('exit', (code) => reject(new Error(`exited ${code}: ${err}`)));
  });
  return { child, url, stderr: () => err };
}

function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], headers: res.headers, body }));
    }).on('error', reject);
  });
}

/** Resolves with the first `snapshot` frame that satisfies `want`. */
function waitForSnapshot(port, want) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events' }, (res) => {
      let buf = '';
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const m = /^event: snapshot\ndata: (.*)$/s.exec(frame);
          if (m) {
            const snap = JSON.parse(m[1]);
            if (want(snap)) {
              req.destroy();
              resolve(snap);
            }
          }
        }
      });
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
    setTimeout(() => {
      req.destroy();
      reject(new Error('no matching snapshot in 5 s'));
    }, 5000).unref();
  });
}

test('binds_loopback_only', async () => {
  const s = start();
  try {
    const { host } = await s.url;
    assert.equal(host, '127.0.0.1');
  } finally {
    s.child.kill();
  }
});

test('serves_page_and_its_scripts_only', async () => {
  const s = start();
  try {
    const { port } = await s.url;
    const page = await get(port, '/');
    assert.equal(page.status, 200);
    assert.match(page.type, /text\/html/);
    assert.match(page.body, /<title>/);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.match((await get(port, '/app.js')).type, /javascript/);
    assert.match((await get(port, '/export.mjs')).type, /javascript/);
    assert.equal((await get(port, '/parse.mjs')).status, 404);
    assert.equal((await get(port, '/../package.json')).status, 404);
  } finally {
    s.child.kill();
  }
});

test('rejects_foreign_host_header', async () => {
  const s = start();
  try {
    const { port } = await s.url;
    assert.equal((await get(port, '/', { Host: 'evil.example' })).status, 403);
    assert.equal((await get(port, '/events', { Host: `evil.example:${port}` })).status, 403);
    assert.equal((await get(port, '/', { Host: `localhost:${port}` })).status, 200);
  } finally {
    s.child.kill();
  }
});

test('events_sends_snapshot_after_input', async () => {
  const s = start();
  try {
    const { port } = await s.url;
    const snap = waitForSnapshot(port, (x) => x.calls.some((c) => c.room === '22' && c.people.some((p) => p.name === 'Juan Cruz')));
    s.child.stdin.write([F.REGISTER_B, F.CONN_B_CONNECTED, F.UNRELATED].join('\n') + '\n');
    const got = await snap;
    assert.equal(got.input, 'live');
    assert.equal(got.calls[0].lines.length, 1);
  } finally {
    s.child.kill();
  }
});

test('marks_input_ended_on_stdin_close', async () => {
  const s = start();
  try {
    const { port } = await s.url;
    const snap = waitForSnapshot(port, (x) => x.input === 'ended');
    s.child.stdin.end(F.CONN_B_CONNECTED + '\n');
    const got = await snap;
    assert.equal(got.calls.length, 1);
  } finally {
    s.child.kill();
  }
});

test('port_in_use_exits_naming_PORT', async () => {
  const first = start();
  try {
    const { port } = await first.url;
    const second = spawn(process.execPath, [MAIN], { env: { ...process.env, PORT: String(port) }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    second.stderr.on('data', (d) => (err += d));
    const code = await new Promise((resolve) => second.on('exit', resolve));
    assert.notEqual(code, 0);
    assert.match(err, /PORT/);
  } finally {
    first.child.kill();
  }
});
