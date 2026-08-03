import { parseAttachedLogs } from "../../components/TechAdmin/ticketTypes";

describe("parseAttachedLogs", () => {
  it("parses a well-formed envelope", () => {
    const value = {
      mode: "last_20",
      collected_at: "2026-01-01T00:00:00.000Z",
      client: [{ ts: "t1", level: "error", message: "boom" }],
      server: [{ ts: "t2", level: "WARN", target: "src", message: "warned" }],
    };

    const parsed = parseAttachedLogs(value);
    expect(parsed).not.toBeNull();
    expect(parsed?.mode).toBe("last_20");
    expect(parsed?.client).toHaveLength(1);
    expect(parsed?.server).toHaveLength(1);
  });

  it("returns null for null, undefined, and non-object values", () => {
    expect(parseAttachedLogs(null)).toBeNull();
    expect(parseAttachedLogs(undefined)).toBeNull();
    expect(parseAttachedLogs("not-an-object")).toBeNull();
    expect(parseAttachedLogs(42)).toBeNull();
  });

  it("returns null when mode is missing or invalid", () => {
    expect(parseAttachedLogs({ collected_at: "t", client: [], server: [] })).toBeNull();
    expect(parseAttachedLogs({ mode: "bogus", collected_at: "t", client: [], server: [] })).toBeNull();
  });

  it("returns null when collected_at is missing", () => {
    expect(parseAttachedLogs({ mode: "last_20", client: [], server: [] })).toBeNull();
  });

  it("filters out non-conforming entries rather than rejecting the whole envelope", () => {
    const value = {
      mode: "latest_error",
      collected_at: "t",
      client: [
        { ts: "t1", level: "error", message: "good" },
        { message: "missing ts and level" },
        "not-an-object",
        null,
      ],
      server: 5, // wrong type entirely
    };

    const parsed = parseAttachedLogs(value);
    expect(parsed).not.toBeNull();
    expect(parsed?.client).toEqual([{ ts: "t1", level: "error", message: "good" }]);
    expect(parsed?.server).toEqual([]);
  });

  it("defaults client/server to empty arrays when absent", () => {
    const parsed = parseAttachedLogs({ mode: "last_20", collected_at: "t" });
    expect(parsed).toEqual({ mode: "last_20", collected_at: "t", client: [], server: [] });
  });
});
