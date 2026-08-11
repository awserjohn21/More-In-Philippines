import {
  installGlobalErrorListeners,
  uninstallGlobalErrorListeners,
  recordBoundaryError,
  recordLog,
  getRecentLogs,
  getLatestError,
  getRecentErrors,
  clearClientLogs,
  formatLogEntries,
  trimLogsToByteBudget,
  MAX_CLIENT_LOG_ENTRIES,
  DEFAULT_LOG_WINDOW,
  ClientLogEntry,
} from "../../components/ErrorHandling/clientLogBuffer";

describe("clientLogBuffer", () => {
  afterEach(() => {
    uninstallGlobalErrorListeners();
    clearClientLogs();
  });

  it("captures console.error while still forwarding to the original console", () => {
    const originalError = console.error;
    const spy = jest.fn();
    console.error = spy;
    // installGlobalErrorListeners captures whatever console.error is AT INSTALL TIME.
    installGlobalErrorListeners({ captureConsoleLog: false });

    console.error("boom", 42);

    expect(spy).toHaveBeenCalledWith("boom", 42);
    expect(getRecentLogs()).toHaveLength(1);
    expect(getRecentLogs()[0].level).toBe("error");
    expect(getRecentLogs()[0].message).toContain("boom");

    console.error = originalError;
  });

  it("captures console.warn", () => {
    installGlobalErrorListeners({ captureConsoleLog: false });
    console.warn("careful");
    expect(getRecentLogs().some((e) => e.level === "warn" && e.message.includes("careful"))).toBe(true);
  });

  it("does not capture console.log by default", () => {
    installGlobalErrorListeners();
    console.log("just chatting");
    expect(getRecentLogs().some((e) => e.message.includes("just chatting"))).toBe(false);
  });

  it("captures console.log/info when explicitly enabled", () => {
    installGlobalErrorListeners({ captureConsoleLog: true });
    console.log("hello");
    console.info("info line");
    expect(getRecentLogs().some((e) => e.level === "log" && e.message.includes("hello"))).toBe(true);
    expect(getRecentLogs().some((e) => e.level === "info" && e.message.includes("info line"))).toBe(true);
  });

  it("caps the ring at MAX_CLIENT_LOG_ENTRIES, evicting the oldest first", () => {
    for (let i = 0; i < MAX_CLIENT_LOG_ENTRIES + 10; i++) {
      recordLog("log", `event ${i}`);
    }
    const all = getRecentLogs(MAX_CLIENT_LOG_ENTRIES);
    expect(all).toHaveLength(MAX_CLIENT_LOG_ENTRIES);
    expect(all[0].message).toBe("event 10");
  });

  it("getRecentLogs defaults to the last 20, oldest-first, and clamps an oversized n", () => {
    for (let i = 0; i < 30; i++) recordLog("log", `event ${i}`);

    const defaulted = getRecentLogs();
    expect(defaulted).toHaveLength(DEFAULT_LOG_WINDOW);
    expect(defaulted[0].message).toBe("event 10");
    expect(defaulted[defaulted.length - 1].message).toBe("event 29");

    expect(getRecentLogs(9_999)).toHaveLength(30 > MAX_CLIENT_LOG_ENTRIES ? MAX_CLIENT_LOG_ENTRIES : 30);
  });

  it("getLatestError returns the most recent error/fatal and skips warnings", () => {
    recordLog("warn", "a warning");
    recordLog("log", "just info");
    expect(getLatestError()).toBeNull();

    recordLog("error", "first error");
    recordLog("warn", "another warning");
    recordLog("error", "second error");

    expect(getLatestError()?.message).toBe("second error");
  });

  it("recordBoundaryError records at level fatal and includes a truncated component stack", () => {
    recordBoundaryError(new TypeError("render exploded"), {
      componentStack: "in A\nin B\nin C\nin D\nin E\nin F\nin G",
    });

    const entry = getRecentLogs()[0];
    expect(entry.level).toBe("fatal");
    expect(entry.message).toContain("TypeError: render exploded");
    expect(entry.message).toContain("in A");
    expect(entry.message).not.toContain("in G");
  });

  it("captures window error and unhandledrejection events", () => {
    installGlobalErrorListeners();

    window.dispatchEvent(
      new ErrorEvent("error", { message: "uncaught boom", filename: "app.js", lineno: 12 })
    );
    expect(getRecentLogs().some((e) => e.source === "window.onerror" && e.message.includes("uncaught boom"))).toBe(
      true
    );

    const rejectionEvent = new Event("unhandledrejection") as PromiseRejectionEvent & {
      reason: unknown;
    };
    Object.defineProperty(rejectionEvent, "reason", { value: new Error("rejected") });
    window.dispatchEvent(rejectionEvent);
    expect(
      getRecentLogs().some((e) => e.source === "unhandledrejection" && e.message.includes("rejected"))
    ).toBe(true);
  });

  it("does not throw and produces exactly one entry when a logged value's toJSON throws", () => {
    installGlobalErrorListeners({ captureConsoleLog: false });
    const hostile = {
      toJSON() {
        throw new Error("nope");
      },
    };

    expect(() => console.error(hostile)).not.toThrow();
    expect(getRecentLogs()).toHaveLength(1);
  });

  it("truncates messages longer than the character cap", () => {
    recordLog("log", "x".repeat(5_000));
    const entry = getRecentLogs()[0];
    expect(entry.message.length).toBeLessThan(5_000);
    expect(entry.message.endsWith("(truncated)")).toBe(true);
  });

  it("redacts bearer tokens, nsec keys, and JWTs before storing", () => {
    recordLog("error", "Authorization: Bearer abcdefgh12345678");
    recordLog("error", `leaked nsec1${"q".repeat(30)} tail`);
    recordLog(
      "error",
      "token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"
    );

    const messages = getRecentLogs().map((e) => e.message).join(" | ");
    expect(messages).not.toContain("abcdefgh12345678");
    expect(messages).toContain("[redacted]");
    expect(messages).toContain("[redacted-nsec]");
    expect(messages).toContain("[redacted-jwt]");
  });

  it("is idempotent under a double install", () => {
    installGlobalErrorListeners({ captureConsoleLog: false });
    installGlobalErrorListeners({ captureConsoleLog: false });
    console.error("once");
    expect(getRecentLogs().filter((e) => e.message.includes("once"))).toHaveLength(1);
  });

  it("uninstall restores the original console.error identity", () => {
    const original = console.error;
    installGlobalErrorListeners({ captureConsoleLog: false });
    expect(console.error).not.toBe(original);
    uninstallGlobalErrorListeners();
    expect(console.error).toBe(original);
  });

  it("getRecentErrors (legacy adapter) returns formatted strings", () => {
    recordLog("error", "legacy caller expects strings");
    const legacy = getRecentErrors();
    expect(Array.isArray(legacy)).toBe(true);
    expect(legacy[0]).toContain("ERROR");
    expect(legacy[0]).toContain("legacy caller expects strings");
  });

  it("formatLogEntries renders one line per entry with timestamp and level", () => {
    const entries: ClientLogEntry[] = [
      { ts: "2026-01-01T00:00:00.000Z", level: "error", message: "boom" },
    ];
    expect(formatLogEntries(entries)).toBe("2026-01-01T00:00:00.000Z  ERROR  boom");
  });

  it("trimLogsToByteBudget drops oldest entries until under budget, leaving input untouched if already small", () => {
    const small: ClientLogEntry[] = [{ ts: "t", level: "log", message: "hi" }];
    expect(trimLogsToByteBudget(small, 10_000)).toEqual(small);

    const big: ClientLogEntry[] = Array.from({ length: 20 }, (_, i) => ({
      ts: "t",
      level: "log" as const,
      message: `entry-${i}-${"x".repeat(200)}`,
    }));
    const trimmed = trimLogsToByteBudget(big, 1_000);
    expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(1_000);
    expect(trimmed.length).toBeLessThan(big.length);
    expect(trimmed[trimmed.length - 1].message).toContain("entry-19");
  });
});
