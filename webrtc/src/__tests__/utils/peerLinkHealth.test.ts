/**
 * Tests for the mesh link-health rule.
 *
 * These exist because the previous two-state version of this logic wedged a mesh pair
 * permanently and the only way to see it was to get four people into a room at the wrong moment.
 * Each test below names the real failure it guards against.
 */
import {
  classifyCallHealth,
  weOwnTheOffer,
  NEGOTIATION_BUDGET_MS,
  DISCONNECT_GRACE_MS,
  type CallMeta,
  type PcStates,
} from "../../components/Utils/peerLinkHealth";

const NOW = 1_000_000;

const meta = (over: Partial<CallMeta> = {}): CallMeta => ({
  dir: "out",
  createdAt: NOW,
  negotiated: false,
  disconnectedSince: null,
  answeredWithoutMedia: false,
  ...over,
});

const pc = (
  connectionState: RTCPeerConnectionState,
  iceConnectionState: RTCIceConnectionState = "new",
): PcStates => ({ connectionState, iceConnectionState });

describe("classifyCallHealth", () => {
  describe("the immortal corpses that caused the deadlock", () => {
    it("treats an unanswered inbound call (no RTCPeerConnection) as connecting, not connected", () => {
      // peerjs builds no pc until answer(). The old predicate read `!pc` as live, so a single
      // unanswered inbound suppressed every later re-dial to that peer for the whole session.
      expect(classifyCallHealth(undefined, meta({ dir: "in" }), NOW + 1000)).toBe("connecting");
    });

    it("expires an unanswered inbound call once it is past the negotiation budget", () => {
      expect(
        classifyCallHealth(undefined, meta({ dir: "in" }), NOW + NEGOTIATION_BUDGET_MS + 1),
      ).toBe("dead");
    });

    it("treats an outbound call parked in 'new' as connecting, not connected", () => {
      // peerjs builds the pc eagerly in the constructor, where it sits in "new" forever if the
      // far side never answers. The old predicate read this as live, too.
      expect(classifyCallHealth(pc("new"), meta(), NOW + 1000)).toBe("connecting");
    });

    it("expires an outbound call still stuck in 'new' past the negotiation budget", () => {
      // This single transition is what makes the deadlock impossible: waiting is always finite,
      // so a wedged pair always becomes re-dialable.
      expect(classifyCallHealth(pc("new"), meta(), NOW + NEGOTIATION_BUDGET_MS + 1)).toBe("dead");
    });

    it("expires a connection stuck in 'connecting' past the budget", () => {
      expect(
        classifyCallHealth(pc("connecting", "checking"), meta(), NOW + NEGOTIATION_BUDGET_MS + 1),
      ).toBe("dead");
    });
  });

  describe("connected", () => {
    it.each<[string, PcStates]>([
      ["connectionState connected", pc("connected", "checking")],
      ["iceConnectionState connected", pc("connecting", "connected")],
      ["iceConnectionState completed", pc("connecting", "completed")],
    ])("reports connected when %s", (_label, states) => {
      expect(classifyCallHealth(states, meta(), NOW + 1000)).toBe("connected");
    });

    it("stays connected well past the negotiation budget", () => {
      // The budget bounds coming-up, never an established call.
      expect(
        classifyCallHealth(pc("connected"), meta({ negotiated: true }), NOW + 10 * NEGOTIATION_BUDGET_MS),
      ).toBe("connected");
    });
  });

  describe("dead", () => {
    it.each<[string, PcStates]>([
      ["connectionState failed", pc("failed")],
      ["connectionState closed", pc("closed")],
      ["iceConnectionState failed", pc("connecting", "failed")],
      ["iceConnectionState closed", pc("connecting", "closed")],
    ])("reports dead immediately when %s", (_label, states) => {
      expect(classifyCallHealth(states, meta(), NOW + 1)).toBe("dead");
    });
  });

  describe("the 'disconnected' grace window", () => {
    it("keeps a freshly disconnected call as connecting", () => {
      // peerjs deliberately ignores ICE "disconnected" because it self-heals in 1-3s on mobile.
      // The old dead-state list included it and reaped recoverable connections on sight.
      expect(
        classifyCallHealth(
          pc("disconnected"),
          meta({ disconnectedSince: NOW }),
          NOW + DISCONNECT_GRACE_MS - 1,
        ),
      ).toBe("connecting");
    });

    it("declares it dead once the grace window has elapsed", () => {
      expect(
        classifyCallHealth(
          pc("disconnected"),
          meta({ disconnectedSince: NOW }),
          NOW + DISCONNECT_GRACE_MS + 1,
        ),
      ).toBe("dead");
    });

    it("starts the grace clock at 'now' when disconnectedSince was never recorded", () => {
      // Guards against a missing watchdog stamp instantly killing a recoverable connection.
      expect(
        classifyCallHealth(pc("disconnected"), meta({ disconnectedSince: null }), NOW + 99_999),
      ).toBe("connecting");
    });

    it("grace is judged from the disconnect, not from connection age", () => {
      const old = meta({ createdAt: NOW - 10 * NEGOTIATION_BUDGET_MS, disconnectedSince: NOW });
      expect(classifyCallHealth(pc("disconnected"), old, NOW + 1000)).toBe("connecting");
    });
  });
});

describe("weOwnTheOffer", () => {
  it("gives the offer to the lexicographically smaller peer id", () => {
    expect(weOwnTheOffer("aaa", "bbb")).toBe(true);
    expect(weOwnTheOffer("bbb", "aaa")).toBe(false);
  });

  it("is antisymmetric, so exactly one side of a pair owns the offer", () => {
    // This is the property the whole glare resolution rests on: both sides evaluate it
    // independently and must never both keep, or both discard, their connection.
    const ids = ["0f2c", "3a11", "9b0e", "c74d", "ffff"];
    for (const a of ids) {
      for (const b of ids) {
        if (a === b) continue;
        expect(weOwnTheOffer(a, b)).toBe(!weOwnTheOffer(b, a));
      }
    }
  });

  it("declines ownership when our own id is not known yet", () => {
    // The answer side's safe fallback: answering can never deadlock. (The dial side applies the
    // opposite default deliberately -- see callPeerIfReady.)
    expect(weOwnTheOffer(null, "bbb")).toBe(false);
    expect(weOwnTheOffer("", "bbb")).toBe(false);
  });
});
