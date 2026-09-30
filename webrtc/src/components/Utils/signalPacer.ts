/**
 * Spacing for anything that writes to the PeerJS signaling socket.
 *
 * ## Why one shared clock
 *
 * PeerJS opens exactly one WebSocket per `Peer` instance, and serializes every
 * OFFER/ANSWER/CANDIDATE for every mesh peer onto that single TCP stream. Because TCP delivers
 * in order, one delayed segment on a weak link blocks every message queued behind it — so a
 * burst of simultaneous handshakes doesn't fail one at a time, it stalls *together*.
 *
 * The first attempt at this spaced only the outgoing dial fan-out, using a per-batch index
 * offset. That was the wrong shape twice over: it left the answer side (which is the *larger*
 * half of the burst for someone joining a busy room) completely unspaced, and two independently
 * spaced batches can still land on the same millisecond because neither knows about the other.
 *
 * Dials and answers contend for the same socket, so they must share one clock. Everything that
 * initiates signaling goes through `pace()`, and the pacer holds successive actions at least
 * `spacingMs` apart regardless of which code path scheduled them -- up to the bound below, past
 * which spacing is deliberately given up in favor of a cap on total delay.
 *
 * ## Ordering and bounds
 *
 * Actions run in the order they were paced. `maxDelayMs` caps how far into the future any single
 * action can be pushed, so a long queue degrades into a smaller burst rather than an unbounded
 * delay — losing a dial entirely would be worse than sending it early. Concretely, once the queue
 * is deep enough that the next slot would land past `maxDelayMs`, every further action clamps to
 * that same cap and the `spacingMs` guarantee above no longer holds for it -- actions bunch at
 * the cap instead. That is out of reach in this app's 5-participant room (nowhere near enough
 * queued actions to hit the default cap), but is a real property of the pacer itself, not just of
 * how this app happens to use it. Nothing runs after `cancelAll()`, which is what makes teardown
 * safe.
 */

export interface SignalPacerOptions {
  /** Minimum gap between successive paced actions. */
  spacingMs: number;
  /**
   * Ceiling on how far ahead one action may be scheduled. Beyond this the queue stops growing
   * and actions bunch at the cap — deliberately, because an unbounded wait would blow through
   * `NEGOTIATION_BUDGET_MS` and get the connection reaped as dead.
   */
  maxDelayMs?: number;
  /** Injectable for tests. */
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => number;
  cancel?: (handle: number) => void;
}

export interface SignalPacer {
  /** Run `fn` no sooner than `spacingMs` after the previously paced action. */
  pace(fn: () => void): void;
  /** Drop everything pending and refuse further work. Call on teardown. */
  cancelAll(): void;
  /** Re-arm after `cancelAll`, clearing the clock. */
  reset(): void;
  /** Actions currently waiting. Exposed for tests and diagnostics. */
  pendingCount(): number;
}

export const DEFAULT_MAX_PACING_DELAY_MS = 3_000;

export function createSignalPacer(options: SignalPacerOptions): SignalPacer {
  const spacingMs = Math.max(0, options.spacingMs);
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_PACING_DELAY_MS;
  const now = options.now ?? (() => Date.now());
  const schedule = options.schedule ?? ((fn, ms) => window.setTimeout(fn, ms));
  const cancel = options.cancel ?? ((handle) => window.clearTimeout(handle));

  /** Earliest time the next paced action may run. */
  let nextSlotAt = 0;
  const handles = new Set<number>();
  let cancelled = false;

  return {
    pace(fn: () => void) {
      if (cancelled) return;
      const t = now();
      let runAt = Math.max(t, nextSlotAt);
      if (runAt - t > maxDelayMs) runAt = t + maxDelayMs;
      // Advance from the scheduled time, not from `t` — otherwise a clamped action would let the
      // one after it run immediately, collapsing the spacing exactly when the queue is longest.
      nextSlotAt = runAt + spacingMs;

      const delay = runAt - t;
      if (delay <= 0) {
        fn();
        return;
      }

      // A holder rather than a bare `let`: an injected scheduler may run the callback
      // synchronously, before the handle exists. Reading a `const` binding at that point would
      // throw (temporal dead zone), and a plain `let` read would be `undefined` — so the handle
      // lives on an object that is safe to read either way. `fired` then tells us whether there
      // is still anything to track.
      const slot: { handle?: number; fired: boolean } = { fired: false };
      slot.handle = schedule(() => {
        slot.fired = true;
        if (slot.handle !== undefined) handles.delete(slot.handle);
        if (!cancelled) fn();
      }, delay);
      if (!slot.fired) handles.add(slot.handle);
    },

    cancelAll() {
      cancelled = true;
      handles.forEach(cancel);
      handles.clear();
    },

    reset() {
      cancelled = false;
      nextSlotAt = 0;
    },

    pendingCount() {
      return handles.size;
    },
  };
}
