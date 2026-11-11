/**
 * Single source of truth for outgoing camera video encoding parameters.
 *
 * The room is a full WebRTC **mesh** capped at 5 participants, so a device in a full room runs
 * four independent encoders over one uplink. The encoder settings previously did not know that:
 * one fixed 500 kbps ceiling applied whether there was 1 outbound stream or 4, which meant a
 * 4-way call asked for 4x the encode work and 4x the egress at identical settings.
 *
 * The product goal is **smoothness over sharpness** — fluid motion matters more than a crisp
 * picture — so when the mesh grows, this trades resolution away and leaves framerate alone.
 *
 * ## Why peer count is a legitimate input, when device tiering was not
 *
 * A per-device tier keyed on `navigator.hardwareConcurrency` was tried here and reverted: two
 * machines with the identical core count (8) behaved oppositely, one handling 720p cleanly and
 * the other blurry and laggy. That rejection was correct, and this is a different class of input:
 *
 *   - Core count is a *proxy* for capability, blind to CPU generation, thermal state, hardware
 *     encoders and background load. Peer count is not a proxy for anything — it is the literal
 *     number of encoders running and streams sharing the uplink. The relationship is arithmetic.
 *   - The failure directions are opposite. The device tier pushed weak machines *up* to 720p,
 *     worse than baseline. This only ever moves *down* from the 1-2 peer settings, so it cannot
 *     regress anyone relative to the previous fixed behaviour.
 *   - It re-evaluates whenever the connection set changes, instead of classifying a device once
 *     for the whole session.
 *
 * Raising the ceiling above 500 kbps at low peer counts is deliberately NOT done here. That is
 * the only direction that can make things worse, and it should not ship without knowing real
 * uplink headroom. The reverted attempt moved both directions at once, which is why there was no
 * way to keep the good half.
 */

/** Ceiling that has been validated across every device tested. Never exceeded, only reduced. */
export const BASE_MAX_BITRATE_BPS = 500_000;

/**
 * Floor, so a roster race or a glare duplicate can never drive the picture to nothing. Also the
 * bitrate used at 3+ peers generally — a 4-peer call previously stepped this down further to
 * 350 kbps, but that made the newest joiner's outbound video blurry and delayed at 426x240
 * (reproduced consistently across devices), so 3 and 4(+) peers now share the same floor.
 */
export const MIN_MAX_BITRATE_BPS = 450_000;

export interface VideoProfileInputs {
  /**
   * Live outbound video senders. Read from `peerRef.current.connections` — NOT the roster, which
   * can include participants whose RTCPeerConnection is not actually up.
   */
  peerCount: number;
}

export interface VideoEncodingProfile {
  maxBitrateBps: number;
  /**
   * Scales the **encoder's input only**. Deliberately not `applyConstraints()` on the live track:
   * changing resolution on a live track renegotiates the camera's hardware format on many
   * devices, which can produce a freeze or a black frame on mobile.
   *
   * Note this is a caution, not a finding from this codebase — an earlier version of this comment
   * cited docs/video/MOBILE_CAMERA_FIX.md as evidence, but that document is about a black
   * self-view tile caused by rendering the <video> element before a stream existed, and its five
   * failed attempts were all srcObject/play() ordering. It contains no constraint experiment.
   * The capture format is instead requested once at acquisition — see buildVideoConstraint.ts.
   */
  scaleResolutionDownBy: number;
  degradationPreference: RTCDegradationPreference;
  /** Logging and tests only. Never read for behaviour. */
  label: string;
}

/**
 * Note there is intentionally no `maxFramerate`. A cap is not a floor: `maxFramerate: 20` forbids
 * 21+ while doing nothing to stop a drop to 9, so it cannot buy the framerate *stability* that
 * smoothness actually consists of, and it does cost the peak. Under `maintain-framerate` Chrome
 * will downscale on its own anyway — but only reactively, after it has already been visibly
 * choppy, which is the "480p to 240p mid-call, unevenly" behaviour observed in production.
 * Setting `scaleResolutionDownBy` up front instead means the encoder starts somewhere it can
 * sustain.
 */
export const computeVideoEncodingProfile = ({
  peerCount,
}: VideoProfileInputs): VideoEncodingProfile => {
  // Clamp before branching: 0 happens between "connection opened" and "sender attached", and
  // values above the 5-user room cap show up transiently during glare or a roster race.
  const peers = Math.min(Math.max(Math.floor(peerCount) || 0, 1), 4);

  if (peers <= 2) {
    return {
      maxBitrateBps: BASE_MAX_BITRATE_BPS,
      scaleResolutionDownBy: 1,
      degradationPreference: "maintain-framerate",
      label: `mesh-${peers}-full`,
    };
  }

  // At 3+ the encoder is the scarce resource, so give it cheaper frames rather than a smaller
  // bit budget for the same frames. 640x360 / 1.5 = 426x240, which still reads fine in a
  // 4-up gallery where each tile is rendered small anyway.
  return {
    maxBitrateBps: MIN_MAX_BITRATE_BPS,
    scaleResolutionDownBy: 1.5,
    degradationPreference: "maintain-framerate",
    label: `mesh-${peers}-reduced`,
  };
};

/**
 * Screen share originally took the opposite strategy from camera video: hold resolution fixed
 * and let `"maintain-resolution"` degrade frame delivery instead, on the theory that a document
 * doesn't move and legibility matters more than framerate. Real multi-participant testing showed
 * that tradeoff backfires as visible stuttering — `"maintain-resolution"` under bandwidth/CPU
 * pressure means dropped/delayed frames, not a smaller picture. Screen share now follows the same
 * strategy as the camera profile below: `degradationPreference: "maintain-framerate"`, and
 * `scaleResolutionDownBy` steps up at 3+ peers, same factor the camera profile uses. The capture
 * feeding this (see `buildScreenShareConstraint`) is 1920x1080 at 15 fps, which is about
 * 1280x720 after that step-down. It had drifted to the camera's 640x360, which made shared text
 * unreadable; the lower frame rate, not a lower resolution, is what keeps full HD from
 * stuttering.
 *
 * Screen share replaces the camera track on the same sender rather than sending alongside it, so
 * a room's aggregate uplink while sharing is (peer count) x (this bitrate), not camera + screen.
 * The bitrate ceilings below are unchanged from before this pass — at the new, much smaller
 * capture resolution they buy meaningfully more headroom per pixel than they did at 1080p, so
 * they were left as a reasoned starting point pending further real-world testing rather than
 * re-tuned in the same change as the resolution/degradation strategy.
 */
export const SCREEN_SHARE_BASE_MAX_BITRATE_BPS = 2_000_000;
export const SCREEN_SHARE_REDUCED_MAX_BITRATE_BPS = 1_200_000;

export interface ScreenShareEncodingProfile {
  maxBitrateBps: number;
  scaleResolutionDownBy: number;
  degradationPreference: RTCDegradationPreference;
  label: string;
}

export const computeScreenShareEncodingProfile = ({
  peerCount,
}: VideoProfileInputs): ScreenShareEncodingProfile => {
  const peers = Math.min(Math.max(Math.floor(peerCount) || 0, 1), 4);
  return {
    maxBitrateBps: peers <= 2 ? SCREEN_SHARE_BASE_MAX_BITRATE_BPS : SCREEN_SHARE_REDUCED_MAX_BITRATE_BPS,
    // 1280x720 / 1.5 ≈ 853x480 -- still legible for shared text/documents at 3+ peers, same
    // scale-down factor the camera profile uses.
    scaleResolutionDownBy: peers <= 2 ? 1 : 1.5,
    degradationPreference: "maintain-framerate",
    label: `screen-${peers <= 2 ? "full" : "reduced"}`,
  };
};

/**
 * Identity of a profile's *behavioural* parameters — everything setParameters actually writes,
 * and nothing else.
 *
 * This is the key for the skip-if-unchanged memo in VideoConference's applyVideoQualityCapToPc.
 * It exists because `label` is NOT safe for that job: the camera labels embed the peer count, so
 * two tiers that resolve to byte-identical encodings carry different labels — `mesh-3-reduced`
 * vs `mesh-4-reduced` (identical ever since 3 and 4 peers were merged onto one bitrate floor),
 * and `mesh-1-full` vs `mesh-2-full`. Keying the memo on the label therefore reconfigured every
 * live encoder in the room on a join that changed nothing at all, which is exactly the hazard
 * that memo was added to avoid: a clean `setParameters` resolve does not guarantee the browser's
 * encoder recovers cleanly, and a receiver can go silently black with no error on either side.
 *
 * Keeping this here rather than inline at the call site means the invariant "the memo key is
 * exactly the written parameters" is testable, and `label` stays logging-only as documented.
 */
export const encodingParamsKey = (
  profile: Pick<
    VideoEncodingProfile,
    "maxBitrateBps" | "scaleResolutionDownBy" | "degradationPreference"
  >,
): string =>
  `${profile.maxBitrateBps}|${profile.scaleResolutionDownBy}|${profile.degradationPreference}`;
