// Checks the one-command local run of the call monitor refuses to start over a run already going.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../run-local.sh', import.meta.url));

test('refuses_when_a_port_is_taken_and_starts_nothing', async () => {
  const blocker = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => blocker.once('listening', r));
  const port = blocker.address().port;
  try {
    const r = spawnSync('bash', [SCRIPT], { env: { ...process.env, PORT: String(port) }, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /in use/);
    assert.match(r.stderr, new RegExp(String(port)));
  } finally {
    blocker.close();
  }
});
