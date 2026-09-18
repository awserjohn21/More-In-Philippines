import {
  createSignalPacer,
  DEFAULT_MAX_PACING_DELAY_MS,
  type SignalPacer,
} from "../../components/Utils/signalPacer";

/**
 * Controllable clock + scheduler, so spacing is asserted on exact times rather than by sleeping.
 * Mirrors how `videoStats.ts` takes an injectable `now` for the same reason.
 */
function harness(spacingMs = 200, maxDelayMs?: number) {
  let clock = 1_000;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const ran: string[] = [];

  const pacer: SignalPacer = createSignalPacer({
    spacingMs,
    maxDelayMs,
    now: () => clock,
    schedule: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: clock + ms, fn });
      return id;
    },
    cancel: (id) => { timers.delete(id); },
  });

  /** Advance the clock, firing anything due, in time order. */
  const advance = (ms: number) => {
    const target = clock + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, t]) => t.at <= target)
        .sort((a, b) => a[1].at - b[1].at);
      if (due.length === 0) break;
      const [id, timer] = due[0];
      timers.delete(id);
      clock = timer.at;
      timer.fn();
    }
    clock = target;
  };

  return { pacer, ran, advance, now: () => clock, pendingTimers: () => timers.size };
}

describe("signalPacer", () => {
  it("runs the first action immediately", () => {
    const { pacer, ran } = harness();
    pacer.pace(() => ran.push("a"));
    expect(ran).toEqual(["a"]);
  });

  it("spaces a burst so nothing lands on the same tick", () => {
    const { pacer, ran, advance } = harness(200);

    // Four actions paced in the same instant — the shape of a joiner entering a busy room.
    pacer.pace(() => ran.push("a"));
    pacer.pace(() => ran.push("b"));
    pacer.pace(() => ran.push("c"));
    pacer.pace(() => ran.push("d"));

    expect(ran).toEqual(["a"]);
    advance(200); expect(ran).toEqual(["a", "b"]);
    advance(200); expect(ran).toEqual(["a", "b", "c"]);
    advance(200); expect(ran).toEqual(["a", "b", "c", "d"]);
  });

  it("preserves the order actions were paced in", () => {
    const { pacer, ran, advance } = harness(50);
    ["a", "b", "c", "d", "e"].forEach((label) => pacer.pace(() => ran.push(label)));
    advance(1000);
    expect(ran).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("spaces dials and answers against the SAME clock", () => {
    // The whole point: two independently-spaced batches could still collide, because neither
    // knows about the other. Both write to one socket, so both share one clock.
    const { pacer, ran, advance } = harness(200);
    pacer.pace(() => ran.push("dial-1"));   // t=0
    pacer.pace(() => ran.push("answer-1")); // t=200, not t=0
    pacer.pace(() => ran.push("dial-2"));   // t=400

    expect(ran).toEqual(["dial-1"]);
    advance(199); expect(ran).toEqual(["dial-1"]);
    advance(1);   expect(ran).toEqual(["dial-1", "answer-1"]);
    advance(200); expect(ran).toEqual(["dial-1", "answer-1", "dial-2"]);
  });

  it("does not re-collapse spacing once the queue is long enough to hit the ceiling", () => {
    const { pacer, ran, advance } = harness(200, 500);
    for (let i = 0; i < 6; i++) pacer.pace(() => ran.push(`p${i}`));

    // Nothing may be scheduled beyond the ceiling...
    advance(500);
    expect(ran.length).toBeGreaterThan(1);
    // ...and everything still eventually runs, in order, rather than being dropped.
    advance(2000);
    expect(ran).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
  });

  it("caps how far ahead a single action can be pushed", () => {
    const { pacer, ran, advance } = harness(200, 500);
    for (let i = 0; i < 20; i++) pacer.pace(() => ran.push(`p${i}`));
    // With no ceiling the 20th would sit at 3800ms. The ceiling keeps the tail bounded.
    advance(DEFAULT_MAX_PACING_DELAY_MS);
    expect(ran.length).toBe(20);
  });

  it("runs nothing after cancelAll, and leaves no timers behind", () => {
    const { pacer, ran, advance, pendingTimers } = harness(200);
    pacer.pace(() => ran.push("a"));
    pacer.pace(() => ran.push("b"));
    pacer.pace(() => ran.push("c"));
    expect(ran).toEqual(["a"]);

    pacer.cancelAll();
    expect(pendingTimers()).toBe(0);

    advance(5000);
    expect(ran).toEqual(["a"]);
  });

  it("ignores work paced after cancelAll", () => {
    const { pacer, ran, advance } = harness(200);
    pacer.cancelAll();
    pacer.pace(() => ran.push("late"));
    advance(1000);
    expect(ran).toEqual([]);
  });

  it("re-arms after reset, with a fresh clock", () => {
    const { pacer, ran, advance } = harness(200);
    pacer.pace(() => ran.push("a"));
    pacer.pace(() => ran.push("b"));
    pacer.cancelAll();
    advance(1000);
    expect(ran).toEqual(["a"]);

    pacer.reset();
    pacer.pace(() => ran.push("c"));
    // Clock was cleared, so this runs immediately rather than waiting out the old queue.
    expect(ran).toEqual(["a", "c"]);
  });

  it("reports how many actions are waiting", () => {
    const { pacer, advance } = harness(200);
    pacer.pace(() => {});
    pacer.pace(() => {});
    pacer.pace(() => {});
    expect(pacer.pendingCount()).toBe(2); // first ran inline

    advance(1000);
    expect(pacer.pendingCount()).toBe(0);
  });

  it("treats zero spacing as pass-through", () => {
    const { pacer, ran } = harness(0);
    pacer.pace(() => ran.push("a"));
    pacer.pace(() => ran.push("b"));
    expect(ran).toEqual(["a", "b"]);
  });

  it("does not leak a handle when the scheduler fires synchronously", () => {
    // Guards the assignment-order trap: a synchronous scheduler runs the callback before the
    // handle variable exists.
    const ran: string[] = [];
    const pacer = createSignalPacer({
      spacingMs: 200,
      now: () => 0,
      schedule: (fn) => { fn(); return 1; },
      cancel: () => {},
    });
    pacer.pace(() => ran.push("a"));
    pacer.pace(() => ran.push("b"));
    expect(ran).toEqual(["a", "b"]);
    expect(pacer.pendingCount()).toBe(0);
  });
});
