// Lets you drag your small picture during a phone call to any corner, where it snaps into place.
// This runs when the user presses and drags that picture. If it fails the picture won't move,
// jumps back to where it was, or a tap on its ⋮ button stops opening the menu.
import type { PointerEvent } from "react";
import { nearestCorner, type PipCorner } from "./phoneLayout";

// Below this a press is a tap: the remote's picture carries the host's ⋮ button, and capturing
// the pointer on every press would swallow that button's click.
const DRAG_START_PX = 6;

export function pipDragHandlers(onDrop: (corner: PipCorner) => void) {
  let start: { x: number; y: number; id: number } | null = null;
  let dragging = false;
  const reset = (el: HTMLElement) => { el.style.transform = ""; start = null; dragging = false; };
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      dragging = false;
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dragging) {
        if (Math.hypot(dx, dy) < DRAG_START_PX) return;
        dragging = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      e.currentTarget.style.transform = `translate(${dx}px, ${dy}px)`;
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const el = e.currentTarget;
      const stage = el.offsetParent as HTMLElement | null;
      if (dragging && stage) {
        const s = stage.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        onDrop(nearestCorner(r.left + r.width / 2 - s.left, r.top + r.height / 2 - s.top, s.width, s.height));
      }
      reset(el);
    },
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      reset(e.currentTarget);
    },
  };
}
