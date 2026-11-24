// The in-app pro bono code boxes: typing moves on, a paste fills every box, and what reaches the
// paywall is still a code isProBonoCodeFormat accepts. A paste that lost characters failed silently.
jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, default: { get: jest.fn() } }));

import { isProBonoCodeFormat, proBonoChunks, typeIntoChunk } from "../../components/Utils/proBonoCode";

describe("pro bono code boxes", () => {
  it("splits a code with or without dashes into four boxes", () => {
    expect(proBonoChunks("K7PQ-M2XA-9RTT-ABCD")).toEqual(["K7PQ", "M2XA", "9RTT", "ABCD"]);
    expect(proBonoChunks("k7pqm2xa9rttabcd")).toEqual(["K7PQ", "M2XA", "9RTT", "ABCD"]);
    expect(proBonoChunks("")).toEqual(["", "", "", ""]);
  });

  it("keeps a half-typed box in place", () => {
    const { code } = typeIntoChunk("K7PQ-M2XA--", 2, "9R");
    expect(proBonoChunks(code)).toEqual(["K7PQ", "M2XA", "9R", ""]);
  });

  it("moves on once a box has four characters", () => {
    expect(typeIntoChunk("", 0, "K7PQ").focus).toBe(1);
    expect(typeIntoChunk("", 0, "K7P").focus).toBe(0);
    expect(typeIntoChunk("K7PQ-M2XA-9RTT-", 3, "ABCD").focus).toBe(3);
  });

  it("fills every box from a pasted code, whichever box it lands in", () => {
    for (const box of [0, 2]) {
      const { code, focus } = typeIntoChunk("", box, "k7pq-m2xa-9rtt-abcd");
      expect(proBonoChunks(code)).toEqual(["K7PQ", "M2XA", "9RTT", "ABCD"]);
      expect(focus).toBe(3);
      expect(isProBonoCodeFormat(code)).toBe(true);
    }
  });

  it("flows a short paste on into the next boxes", () => {
    const { code, focus } = typeIntoChunk("K7PQ---", 1, "M2XA9R");
    expect(proBonoChunks(code)).toEqual(["K7PQ", "M2XA", "9R", ""]);
    expect(focus).toBe(2);
  });

  it("folds look-alike letters as the backend does", () => {
    expect(proBonoChunks(typeIntoChunk("", 0, "oIl-").code)[0]).toBe("011");
  });

  it("keeps a pasted legacy 64-character code whole", () => {
    const legacy = "A".repeat(64);
    const { code } = typeIntoChunk("", 0, legacy);
    expect(code).toBe(legacy);
    expect(isProBonoCodeFormat(code)).toBe(true);
  });
});
