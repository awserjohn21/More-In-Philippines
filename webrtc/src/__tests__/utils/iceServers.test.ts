/**
 * Unit tests for the runtime ICE configuration cache.
 *
 * The properties worth protecting here are mostly about *failure*: this module sits in front of
 * every call, and the one thing it must never do is make a call worse than it would have been
 * with no relay at all. So most of these assert graceful degradation rather than the happy path.
 */

import api from "../../components/Utils/apiClient";
import {
  describeIceServers,
  getIceConfig,
  getIceServers,
  isTurnProvisioned,
  primeIceServers,
  resetIceServers,
} from "../../components/Utils/iceServers";
import { STUN_ICE_SERVERS } from "../../config/api";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const mockGet = api.get as jest.Mock;

/** A well-formed response from the backend's /api/turn_credentials. */
const turnResponse = (overrides: Record<string, unknown> = {}) => ({
  data: {
    uris: ["turn:198.51.100.7:3478?transport=udp", "turn:198.51.100.7:3478?transport=tcp"],
    username: "1789529990:42",
    credential: "p7Zgc3UIiz3frugKFFoiJx1BLOU=",
    ttl: 3600,
    ...overrides,
  },
});

beforeEach(() => {
  // The cache is module-level; `clearMocks` doesn't touch it and there's no resetModules here.
  resetIceServers();
  mockGet.mockReset();
});

describe("happy path", () => {
  it("appends TURN after STUN rather than replacing it", async () => {
    mockGet.mockResolvedValue(turnResponse());

    const outcome = await primeIceServers();

    expect(outcome).toEqual({ source: "turn", turnUriCount: 2, ttlSeconds: 3600 });
    const servers = getIceServers();
    // STUN must survive intact and stay first — it is the fallback tier, not a decoration.
    expect(servers.slice(0, STUN_ICE_SERVERS.length)).toEqual(STUN_ICE_SERVERS);
    expect(servers[servers.length - 1]).toEqual({
      urls: ["turn:198.51.100.7:3478?transport=udp", "turn:198.51.100.7:3478?transport=tcp"],
      username: "1789529990:42",
      credential: "p7Zgc3UIiz3frugKFFoiJx1BLOU=",
    });
    expect(isTurnProvisioned()).toBe(true);
  });

  it("reuses the cached credential instead of refetching", async () => {
    mockGet.mockResolvedValue(turnResponse());

    await primeIceServers();
    await primeIceServers();

    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("refetches when forced", async () => {
    mockGet.mockResolvedValue(turnResponse());

    await primeIceServers();
    await primeIceServers({ force: true });

    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("shares one request across concurrent callers", async () => {
    mockGet.mockResolvedValue(turnResponse());

    // The room mount, a rebuild and the refresh timer can easily coincide.
    await Promise.all([primeIceServers(), primeIceServers(), primeIceServers()]);

    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});

describe("the config object identity contract", () => {
  /**
   * peerjs keeps the `config` object we hand it by reference and reads it per RTCPeerConnection.
   * If this module ever *replaced* the object instead of mutating it, credential rotation would
   * silently stop reaching an already-open Peer — and the symptom would be a participant joining
   * a long call and failing to connect, which is miserable to trace back to here.
   */
  it("returns the same object across a credential rotation", async () => {
    mockGet.mockResolvedValue(turnResponse());
    const before = getIceConfig();

    await primeIceServers();

    expect(getIceConfig()).toBe(before);
    expect(before.iceServers).toHaveLength(STUN_ICE_SERVERS.length + 1);
  });
});

describe("degradation", () => {
  it.each([
    ["a 401", { response: { status: 401 } }, "unauthenticated"],
    ["a 403", { response: { status: 403 } }, "unauthenticated"],
    ["a 500", { response: { status: 500 } }, "http-error"],
  ])("falls back to STUN-only on %s", async (_label, err, reason) => {
    mockGet.mockRejectedValue({ isAxiosError: true, ...err });

    const outcome = await primeIceServers();

    expect(outcome).toMatchObject({ source: "stun-only", reason });
    expect(getIceServers()).toEqual(STUN_ICE_SERVERS);
    expect(isTurnProvisioned()).toBe(false);
  });

  it("treats an empty uris list as 'not configured', not an error", async () => {
    // What a dev machine or CI backend answers: no relay exists, and that is fine.
    mockGet.mockResolvedValue({ data: { uris: [], ttl: 0 } });

    const outcome = await primeIceServers();

    expect(outcome).toEqual({ source: "stun-only", reason: "not-configured" });
    expect(getIceServers()).toEqual(STUN_ICE_SERVERS);
  });

  it.each([
    ["no credential", { credential: undefined }],
    ["no username", { username: undefined }],
    ["a non-numeric ttl", { ttl: "soon" }],
  ])("rejects a malformed response with %s", async (_label, overrides) => {
    mockGet.mockResolvedValue(turnResponse(overrides));

    const outcome = await primeIceServers();

    expect(outcome).toEqual({ source: "stun-only", reason: "malformed" });
    expect(getIceServers()).toEqual(STUN_ICE_SERVERS);
  });

  it("never rejects, even when the client throws a non-axios error", async () => {
    mockGet.mockRejectedValue(new Error("boom"));

    await expect(primeIceServers()).resolves.toMatchObject({ source: "stun-only" });
  });
});

describe("a failed refresh must not discard a working relay", () => {
  /**
   * The refresh skew means refreshes fire while the current credential still has minutes left.
   * Dropping the relay tier because one refresh request failed would convert a transient network
   * blip into a lost relay for the remainder of the call.
   */
  it("keeps the existing credential when a forced refresh fails", async () => {
    mockGet.mockResolvedValue(turnResponse());
    await primeIceServers();
    const withTurn = [...getIceServers()];

    mockGet.mockRejectedValue({ isAxiosError: true, response: { status: 500 } });
    const outcome = await primeIceServers({ force: true });

    expect(outcome).toMatchObject({ source: "stun-only" });
    // The outcome reports the failure, but the live config still carries the good credential.
    expect(getIceServers()).toEqual(withTurn);
    expect(isTurnProvisioned()).toBe(true);
  });
});

describe("budgetMs", () => {
  it("resolves stun-only when the request outruns the budget, and still warms the cache", async () => {
    let release: (v: unknown) => void = () => {};
    mockGet.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const outcome = await primeIceServers({ budgetMs: 10 });
    expect(outcome).toEqual({ source: "stun-only", reason: "timeout" });
    // Crucially the caller proceeded; it did not wait and did not fail.
    expect(getIceServers()).toEqual(STUN_ICE_SERVERS);

    // The request was never cancelled — when it lands, the cache is warm for the next Peer.
    release(turnResponse());
    await new Promise((r) => setTimeout(r, 0));
    expect(isTurnProvisioned()).toBe(true);
  });
});

describe("describeIceServers", () => {
  it("returns urls only, never credentials", async () => {
    mockGet.mockResolvedValue(turnResponse());
    await primeIceServers();

    const described = describeIceServers();

    expect(described).toContain("turn:198.51.100.7:3478?transport=udp");
    // This output goes into the diagnostics export, which is attached to support tickets.
    const blob = JSON.stringify(described);
    expect(blob).not.toContain("p7Zgc3UIiz3frugKFFoiJx1BLOU=");
    expect(blob).not.toContain("1789529990:42");
  });

  it("flattens a multi-url entry into separate strings", async () => {
    mockGet.mockResolvedValue(turnResponse());
    await primeIceServers();

    // The TURN entry carries an array of urls; describe must not emit a nested array.
    expect(describeIceServers().every((u) => typeof u === "string")).toBe(true);
  });
});
