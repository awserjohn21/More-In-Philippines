import { pipDragHandlers } from "../../components/Video/pipDrag";

// The phone's small picture: a drag drops it in the nearest corner, a tap stays a tap.

function stage() {
  const parent = document.createElement("div");
  const el = document.createElement("div");
  parent.appendChild(el);
  Object.defineProperty(el, "offsetParent", { value: parent });
  parent.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 800 }) as DOMRect;
  let at = { x: 330, y: 60 };
  el.getBoundingClientRect = () => ({ left: at.x - 48, top: at.y - 68, width: 96, height: 136 }) as DOMRect;
  el.setPointerCapture = jest.fn();
  return { el, moveTo: (x: number, y: number) => { at = { x, y }; } };
}

const ev = (el: HTMLElement, x: number, y: number) =>
  ({ currentTarget: el, clientX: x, clientY: y, pointerId: 1 }) as unknown as React.PointerEvent<HTMLElement>;

describe("pipDragHandlers", () => {
  it("drops the picture in the corner nearest where it was let go", () => {
    const onDrop = jest.fn();
    const h = pipDragHandlers(onDrop);
    const { el, moveTo } = stage();
    h.onPointerDown(ev(el, 330, 60));
    h.onPointerMove(ev(el, 60, 700));
    expect(el.style.transform).toBe("translate(-270px, 640px)");
    moveTo(60, 700);
    h.onPointerUp(ev(el, 60, 700));
    expect(onDrop).toHaveBeenCalledWith("bl");
    expect(el.style.transform).toBe("");
  });

  it("treats a small wobble as a tap, so the menu button still works", () => {
    const onDrop = jest.fn();
    const h = pipDragHandlers(onDrop);
    const { el } = stage();
    h.onPointerDown(ev(el, 330, 60));
    h.onPointerMove(ev(el, 333, 62));
    h.onPointerUp(ev(el, 333, 62));
    expect(onDrop).not.toHaveBeenCalled();
    expect(el.setPointerCapture).not.toHaveBeenCalled();
  });
});
