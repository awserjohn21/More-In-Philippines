// Shared notes during a call come from a separate server; this checks that it answers a plain web
// request at once. When it never answered, the status page showed video consultations as degraded
// on every check since it began, although calls and notes worked. This runs when the status page or
// the deploy monitor checks the server; the symptom is "shared notes during a call may not load".
import { spawn, type ChildProcess } from 'child_process';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';

const root = path.join(__dirname, '../../..');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function request(port: number, reqPath: string, headers: http.OutgoingHttpHeaders = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, headers, timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () => req.destroy(new Error(`no answer to ${reqPath} within 2 s`)));
    req.on('error', reject);
  });
}

describe('shared-notes server answering plain requests', () => {
  let server: ChildProcess;
  let port: number;

  beforeAll(async () => {
    port = await freePort();
    server = spawn(process.execPath, [path.join(root, 'yjs-server.cjs')], {
      cwd: root,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), USE_HTTPS: 'false', JWT_SECRET: 'test-secret' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('yjs-server.cjs did not start within 10 s')), 10000);
      server.stdout?.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('server running')) {
          clearTimeout(timer);
          resolve();
        }
      });
      server.once('exit', (code) => reject(new Error(`yjs-server.cjs exited with ${code}`)));
    });
  }, 15000);

  afterAll(() => {
    server?.kill();
  });

  it('answers a plain request at once instead of hanging', async () => {
    expect(await request(port, '/')).toBe(426);
  });

  it('still refuses a websocket with a bad document name', async () => {
    const status = await request(port, '/test', {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    });
    expect(status).toBe(403);
  });
});
