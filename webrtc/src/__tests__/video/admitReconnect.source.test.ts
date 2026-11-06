import * as fs from 'fs';
import * as path from 'path';

/**
 * Reported 2026-11-06: a guest or walk-in client started at "connecting/reconnecting", and Retry
 * added a second tile while the first stayed stuck at "connecting".
 * - The video link starts before the lawyer admits them, so the video server says "no" and caches
 *   it; after admission the page must reconnect at once, and the cached "no" must be short.
 * - Each rebuild takes a new peer id on the same presence socket; unless the server drops the old
 *   one, every other participant keeps a tile for it.
 */
const root = path.join(__dirname, '../../..');
const vc = fs.readFileSync(path.join(root, 'src/components/Video/VideoConference.tsx'), 'utf-8');
const createPeer = vc.slice(vc.indexOf('function createPeer()'), vc.indexOf('const peer = new Peer(myPeerId'));
const admitted = vc.slice(vc.indexOf('if (type === "admitted")'), vc.indexOf('if (type === "denied")'));

describe('video link after admission and on rebuild', () => {
  it('found the code it checks', () => {
    expect(createPeer.length).toBeGreaterThan(100);
    expect(admitted.length).toBeGreaterThan(50);
  });

  it('leaves dropping the replaced peer id to the server, after the new id joins', () => {
    // Sent before the new join, peer-replaced removed the lawyer's old id while it was still the
    // host, so everyone saw "host left". The server's join handler now drops the old id itself.
    expect(createPeer).not.toMatch(/peer-replaced/);
    const rust = fs.readFileSync(
      path.join(root, 'src-rust/src/components/websockets/video_conference.rs'),
      'utf-8',
    );
    expect(rust).toMatch(/let replaced = self\.id\.clone\(\)\.filter/);
  });

  it('reconnects the video as soon as the person is admitted, if it is not up', () => {
    expect(admitted).toMatch(/retryMediaLinkRef\.current/);
    expect(admitted).toMatch(/\.open/);
    // ...but only one that was refused or dropped, never one still opening normally.
    expect(admitted).toMatch(/peerRetriesRef\.current > 0/);
  });

  it('keeps a refused video or document check cached only briefly', () => {
    for (const file of ['peerjs-server.cjs', 'yjs-server.cjs']) {
      const src = fs.readFileSync(path.join(root, file), 'utf-8');
      const ttl = Number(/const DENY_TTL_MS = ([\d_]+);/.exec(src)![1].replace(/_/g, ''));
      expect(ttl).toBeLessThanOrEqual(3000);
    }
  });
});
