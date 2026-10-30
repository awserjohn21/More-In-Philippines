import { act } from "@testing-library/react";

// jsdom has no Touch constructor, so the events carry a hand-made `touches` list.
export function touch(target: Element, type: string, x: number, y: number) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  act(() => { target.dispatchEvent(e); });
  return e;
}

export function pull(target: Element, dy: number, dx = 0) {
  touch(target, "touchstart", 100, 100);
  touch(target, "touchmove", 100 + dx / 2, 100 + dy / 2);
  const last = touch(target, "touchmove", 100 + dx, 100 + dy);
  touch(target, "touchend", 0, 0);
  return last;
}
