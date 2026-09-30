import {
  computeVideoEncodingProfile,
  computeScreenShareEncodingProfile,
  BASE_MAX_BITRATE_BPS,
  MIN_MAX_BITRATE_BPS,
  SCREEN_SHARE_BASE_MAX_BITRATE_BPS,
  SCREEN_SHARE_REDUCED_MAX_BITRATE_BPS,
  encodingParamsKey,
} from "../../components/Utils/videoEncodingProfile";

/**
 * These assertions encode the two decisions this module exists to protect: that the mesh's
 * per-stream cost falls as the room grows, and that framerate is never the thing sacrificed.
 * The room is capped at 5 participants, so 4 outbound senders is the worst case.
 */

describe("computeVideoEncodingProfile", () => {
  it("leaves 1-2 peers at the previously validated ceiling, so the change cannot regress a 1:1 call", () => {
    for (const peerCount of [1, 2]) {
      const profile = computeVideoEncodingProfile({ peerCount });
      expect(profile.maxBitrateBps).toBe(BASE_MAX_BITRATE_BPS);
      expect(profile.scaleResolutionDownBy).toBe(1);
    }
  });

  it("never raises the bitrate above the validated ceiling at any peer count", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      expect(computeVideoEncodingProfile({ peerCount }).maxBitrateBps).toBeLessThanOrEqual(
        BASE_MAX_BITRATE_BPS,
      );
    }
  });

  it("never drops the bitrate below the floor, so a roster race cannot black out the picture", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      expect(computeVideoEncodingProfile({ peerCount }).maxBitrateBps).toBeGreaterThanOrEqual(
        MIN_MAX_BITRATE_BPS,
      );
    }
  });

  it("is monotonically non-increasing in peer count", () => {
    for (let peerCount = 1; peerCount < 4; peerCount++) {
      expect(computeVideoEncodingProfile({ peerCount }).maxBitrateBps).toBeGreaterThanOrEqual(
        computeVideoEncodingProfile({ peerCount: peerCount + 1 }).maxBitrateBps,
      );
    }
  });

  it("keeps aggregate uplink under 1.8 Mbps across the whole supported range", () => {
    for (let peerCount = 1; peerCount <= 4; peerCount++) {
      const { maxBitrateBps } = computeVideoEncodingProfile({ peerCount });
      expect(maxBitrateBps * peerCount).toBeLessThanOrEqual(1_800_000);
    }
  });

  it("downscales the encoder input once 3+ senders are running", () => {
    expect(computeVideoEncodingProfile({ peerCount: 2 }).scaleResolutionDownBy).toBe(1);
    expect(computeVideoEncodingProfile({ peerCount: 3 }).scaleResolutionDownBy).toBeGreaterThan(1);
    expect(computeVideoEncodingProfile({ peerCount: 4 }).scaleResolutionDownBy).toBeGreaterThan(1);
  });

  it("always prefers framerate over resolution — the whole point of the feature", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      expect(computeVideoEncodingProfile({ peerCount }).degradationPreference).toBe(
        "maintain-framerate",
      );
    }
  });

  it("never sets maxFramerate: a cap cannot buy framerate stability, it only costs the peak", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      expect(computeVideoEncodingProfile({ peerCount })).not.toHaveProperty("maxFramerate");
    }
  });

  it("treats 0 peers as 1, covering the window between connection open and sender attach", () => {
    expect(computeVideoEncodingProfile({ peerCount: 0 })).toEqual(
      computeVideoEncodingProfile({ peerCount: 1 }),
    );
  });

  it("clamps above the 5-user room cap rather than extrapolating downward", () => {
    const atCap = computeVideoEncodingProfile({ peerCount: 4 });
    for (const peerCount of [5, 9, 100]) {
      expect(computeVideoEncodingProfile({ peerCount })).toEqual(atCap);
    }
  });
});

/**
 * Screen share now follows the same degradation strategy as the camera profile above --
 * "maintain-resolution" was tried first and reverted after real multi-participant testing showed
 * it produced visible stuttering (frame delivery degrading under pressure instead of resolution).
 * These assertions protect that same-strategy invariant, plus the higher resolution floor and
 * bitrate ceiling that keep shared text/documents legible.
 */
describe("computeScreenShareEncodingProfile", () => {
  it("scales resolution down at 3+ peers, same as the camera profile", () => {
    for (const peerCount of [1, 2]) {
      expect(computeScreenShareEncodingProfile({ peerCount }).scaleResolutionDownBy).toBe(1);
    }
    for (const peerCount of [3, 4]) {
      expect(computeScreenShareEncodingProfile({ peerCount }).scaleResolutionDownBy).toBe(1.5);
    }
  });

  it("prefers framerate over resolution, same as the camera profile", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      expect(computeScreenShareEncodingProfile({ peerCount }).degradationPreference).toBe(
        "maintain-framerate",
      );
    }
  });

  it("leaves 1-2 peers at the full screen-share ceiling", () => {
    for (const peerCount of [1, 2]) {
      expect(computeScreenShareEncodingProfile({ peerCount }).maxBitrateBps).toBe(
        SCREEN_SHARE_BASE_MAX_BITRATE_BPS,
      );
    }
  });

  it("steps down exactly once, between 2 and 3 peers", () => {
    expect(computeScreenShareEncodingProfile({ peerCount: 2 }).maxBitrateBps).toBe(
      SCREEN_SHARE_BASE_MAX_BITRATE_BPS,
    );
    for (const peerCount of [3, 4]) {
      expect(computeScreenShareEncodingProfile({ peerCount }).maxBitrateBps).toBe(
        SCREEN_SHARE_REDUCED_MAX_BITRATE_BPS,
      );
    }
  });

  it("never drops below the reduced floor, and stays well above the camera profile's ceiling", () => {
    for (let peerCount = 0; peerCount <= 8; peerCount++) {
      const bitrate = computeScreenShareEncodingProfile({ peerCount }).maxBitrateBps;
      expect(bitrate).toBeGreaterThanOrEqual(SCREEN_SHARE_REDUCED_MAX_BITRATE_BPS);
      expect(bitrate).toBeGreaterThan(BASE_MAX_BITRATE_BPS);
    }
  });

  it("clamps above the 5-user room cap rather than extrapolating downward", () => {
    const atCap = computeScreenShareEncodingProfile({ peerCount: 4 });
    for (const peerCount of [5, 9, 100]) {
      expect(computeScreenShareEncodingProfile({ peerCount })).toEqual(atCap);
    }
  });
});

/**
 * The memo key that guards live encoders against pointless reconfiguration.
 *
 * The bug these lock down: VideoConference memoized "already applied" per sender on
 * `profile.label`, but the camera labels embed the peer count. So `mesh-3-reduced` and
 * `mesh-4-reduced` compared unequal despite carrying identical parameters, and the roster-change
 * effect re-stamped every already-live encoder in the room the moment a 4th participant joined —
 * a simultaneous encoder reset on every peer, for no change whatsoever. That is a visible hitch
 * for everyone already in the call, and per applyVideoQualityCapToPc's own comment it also risks
 * a receiver going silently black.
 */
describe("encodingParamsKey", () => {
  it("is equal across the 3→4 peer transition, so a 4th joiner re-stamps nobody", () => {
    const three = computeVideoEncodingProfile({ peerCount: 3 });
    const four = computeVideoEncodingProfile({ peerCount: 4 });
    // Guard the premise as well as the key: if these tiers ever genuinely diverge, this test
    // should start failing rather than silently asserting nothing.
    expect(three.maxBitrateBps).toBe(four.maxBitrateBps);
    expect(three.scaleResolutionDownBy).toBe(four.scaleResolutionDownBy);
    expect(three.degradationPreference).toBe(four.degradationPreference);
    expect(encodingParamsKey(three)).toBe(encodingParamsKey(four));
    // ...even though the labels differ, which is exactly why the label was the wrong key.
    expect(three.label).not.toBe(four.label);
  });

  it("is equal across the 1→2 peer transition", () => {
    expect(encodingParamsKey(computeVideoEncodingProfile({ peerCount: 1 }))).toBe(
      encodingParamsKey(computeVideoEncodingProfile({ peerCount: 2 })),
    );
  });

  it("still differs across the genuine 2→3 tier crossing, so a real change is never skipped", () => {
    expect(encodingParamsKey(computeVideoEncodingProfile({ peerCount: 2 }))).not.toBe(
      encodingParamsKey(computeVideoEncodingProfile({ peerCount: 3 })),
    );
  });

  it("distinguishes camera from screen-share profiles at the same peer count", () => {
    // Screen share and camera land on the same sender via replaceTrack, so their keys must not
    // collide or a share would inherit the camera's cap.
    for (const peerCount of [1, 2, 3, 4]) {
      expect(encodingParamsKey(computeVideoEncodingProfile({ peerCount }))).not.toBe(
        encodingParamsKey(computeScreenShareEncodingProfile({ peerCount })),
      );
    }
  });

  it("changes if any single written parameter changes", () => {
    const base = computeVideoEncodingProfile({ peerCount: 1 });
    expect(encodingParamsKey({ ...base, maxBitrateBps: base.maxBitrateBps + 1 })).not.toBe(
      encodingParamsKey(base),
    );
    expect(encodingParamsKey({ ...base, scaleResolutionDownBy: 2 })).not.toBe(
      encodingParamsKey(base),
    );
    expect(
      encodingParamsKey({ ...base, degradationPreference: "maintain-resolution" }),
    ).not.toBe(encodingParamsKey(base));
  });
});
