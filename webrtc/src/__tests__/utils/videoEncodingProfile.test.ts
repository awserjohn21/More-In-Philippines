import {
  computeVideoEncodingProfile,
  BASE_MAX_BITRATE_BPS,
  MIN_MAX_BITRATE_BPS,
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

  it("keeps aggregate uplink under 1.5 Mbps across the whole supported range", () => {
    for (let peerCount = 1; peerCount <= 4; peerCount++) {
      const { maxBitrateBps } = computeVideoEncodingProfile({ peerCount });
      expect(maxBitrateBps * peerCount).toBeLessThanOrEqual(1_500_000);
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
