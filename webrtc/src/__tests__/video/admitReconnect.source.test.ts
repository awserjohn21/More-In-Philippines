import * as fs from 'fs';
import * as path from 'path';

/**
 * Reported 2026-11-06: a guest or walk-in client started at "connecting/reconnecting", and Retry
 * added a second tile while the first stayed stuck at "connecting".
 * - The video link starts before the lawyer admits them, so the video server says "no" and caches
 *   it; after admission the page must reconnect at once, and the cached "no" must be short.
 * - Each rebuild takes a new peer id; unless the old one is announced as replaced, every other
 *   participant keeps a tile for it. The presence server already handles `peer-replaced`.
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

  it('announces the peer id a rebuild replaces, before the new one joins', () => {
    expect(createPeer).toMatch(/type:\s*"peer-replaced"/);
    expect(createPeer).toMatch(/oldPeerId/);
  });

  it('reconnects the video as soon as the person is admitted, if it is not up', () => {
    expect(admitted).toMatch(/retryMediaLinkRef\.current/);
    expect(admitted).toMatch(/\.open/);
  });

  it('keeps a refused video or document check cached only briefly', () => {
    for (const file of ['peerjs-server.cjs', 'yjs-server.cjs']) {
      const src = fs.readFileSync(path.join(root, file), 'utf-8');
      const ttl = Number(/const DENY_TTL_MS = ([\d_]+);/.exec(src)![1].replace(/_/g, ''));
      expect(ttl).toBeLessThanOrEqual(3000);
    }
  });
});
