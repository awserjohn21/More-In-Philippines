// Pull down at the top of a page inside the MoreInLaw app to reload it with the latest bookings,
// requests and payments. This runs when the user drags down from the top of the dashboard,
// clients, calendar or any other page opened from the app. If pulling does nothing, the spinner
// never goes away, a list scrolls the page instead of itself, or a sideways swipe reloads, look here.

import { useCallback, useEffect, useRef, useState } from "react";

export const PULL_TRIGGER_PX = 64;
const PULL_MAX_PX = 96;
const RESISTANCE = 0.5;
// Long enough to register as "it checked". A refresh that returns instantly
// would otherwise flash the spinner for one frame and read as nothing happening.
const MIN_SPIN_MS = 500;

/** Inside `root`, is anything between the finger and `root` scrolled away from its top? */
function insideScrolledBox(target: EventTarget | null, root: HTMLElement): boolean {
  for (let n = target instanceof Element ? target : null; n && n !== root; n = n.parentElement) {
    if (n.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Pull-to-refresh, ported from MoreInLaw - Offline's hook so both feel the same.
 * Returns a callback ref for the element plus the state the indicator draws.
 *
 * `touchmove` is registered by hand with `passive: false`: React's touch
 * handlers are passive, so they cannot stop the page scrolling while the user pulls.
 * Listening on the element rather than the document keeps portaled drawers,
 * dialogs and the bottom sheet out: their touches never reach it.
 */
export function usePullToRefresh<T extends HTMLElement>(
  onRefresh: () => unknown,
  enabled: () => boolean = () => true,
) {
  const [el, setEl] = useState<T | null>(null);
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef({ onRefresh, enabled });
  latest.current = { onRefresh, enabled };

  useEffect(() => {
    if (!el) return;
    let startX = 0;
    let startY: number | null = null;
    let decided = false;
    let distance = 0;
    let busy = false;
    const atTop = () => el.scrollTop <= 0 && (document.scrollingElement?.scrollTop ?? 0) <= 0;

    const start = (e: TouchEvent) => {
      const ok = !busy && atTop() && !insideScrolledBox(e.target, el) && latest.current.enabled();
      startY = ok ? e.touches[0].clientY : null;
      startX = ok ? e.touches[0].clientX : 0;
      decided = false;
      distance = 0;
    };
    const move = (e: TouchEvent) => {
      if (startY === null) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      // Filter pills and the home carousel swipe sideways; a diagonal start must not become a pull.
      if (!decided) {
        decided = true;
        if (Math.abs(dx) > Math.abs(dy)) {
          startY = null;
          return;
        }
      }
      if (dy <= 0 || !atTop()) {
        if (distance) setPull(0);
        distance = 0;
        return;
      }
      e.preventDefault();
      distance = Math.min(PULL_MAX_PX, dy * RESISTANCE);
      setDragging(true);
      setPull(distance);
    };
    const end = () => {
      if (startY === null) return;
      startY = null;
      setDragging(false);
      if (distance < PULL_TRIGGER_PX) {
        setPull(0);
        return;
      }
      busy = true;
      setRefreshing(true);
      setPull(PULL_TRIGGER_PX);
      const began = Date.now();
      void Promise.resolve()
        .then(() => latest.current.onRefresh())
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => {
            busy = false;
            setRefreshing(false);
            setPull(0);
          }, Math.max(0, MIN_SPIN_MS - (Date.now() - began)));
        });
    };

    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [el]);

  const ref = useCallback((node: T | null) => setEl(node), []);
  return { ref, pull, dragging, refreshing };
}
