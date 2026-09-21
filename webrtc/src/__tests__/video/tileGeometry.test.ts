import {
  MIN_TILE_HEIGHT_PX,
  MIN_TILE_WIDTH_PX,
  TILE_ASPECT,
  TILE_GAP_PX,
  fitPhoneTileHeight,
  fitTiles,
} from "../../components/Video/tileGeometry";

/**
 * The room's band-2 height on a phone: viewport, less the 52px header band, the
 * 82px control band, the body band's own 16px top padding and the gallery's 24px
 * stage gutter. Kept as a helper so each case reads as a device, not a number.
 */
const phoneSpace = (width: number, height: number) => ({
  availW: width - 32, // body band's 16px horizontal padding, both sides
  availH: height - 52 - 82 - 16 - 24,
});

const stackHeight = (tile: number, count: number) => tile * count + TILE_GAP_PX * (count - 1);

describe("fitPhoneTileHeight", () => {
  // The regression this function exists for. Before it, every phone tile was a
  // full-width 16:9 box (~184px on a 360px phone) no matter how many there were,
  // so a full room needed roughly 950px of a band that has about 630 — and the
  // gallery had no overflow on phones, so the excess scrolled the whole room.
  it.each([
    ["Galaxy S / 360x800", 360, 800],
    ["iPhone 14 / 390x844", 390, 844],
    ["Pixel 7 / 393x852", 393, 852],
  ])("fits a full five-person room on screen: %s", (_name, w, h) => {
    const { availW, availH } = phoneSpace(w, h);
    const tile = fitPhoneTileHeight(5, availW, availH);
    expect(stackHeight(tile, 5)).toBeLessThanOrEqual(availH);
  });

  it("fits every room size from two to five participants", () => {
    const { availW, availH } = phoneSpace(390, 844);
    for (let count = 2; count <= 5; count++) {
      const tile = fitPhoneTileHeight(count, availW, availH);
      expect(stackHeight(tile, count)).toBeLessThanOrEqual(availH);
    }
  });

  it("never returns a tile taller than its own 16:9 height at full width", () => {
    // Otherwise a two-person call on a tall phone would stretch each tile past the
    // frame it has to fill and letterbox it.
    const { availW, availH } = phoneSpace(390, 844);
    expect(fitPhoneTileHeight(2, availW, availH)).toBeLessThanOrEqual(availW / TILE_ASPECT);
  });

  it("stops shrinking at the legibility floor rather than fitting at any cost", () => {
    // A short phone with a full room: the column overflows on purpose, and the
    // gallery scrolls. Shrinking past this would fit the space and show nothing.
    const tile = fitPhoneTileHeight(5, 343, 200);
    expect(tile).toBe(MIN_TILE_HEIGHT_PX);
    expect(stackHeight(tile, 5)).toBeGreaterThan(200);
  });

  it("derives its floor from the same constant fitTiles uses", () => {
    expect(MIN_TILE_HEIGHT_PX).toBe(Math.round(MIN_TILE_WIDTH_PX / TILE_ASPECT));
  });

  it("gives a single participant the whole column, up to its natural height", () => {
    const { availW, availH } = phoneSpace(390, 844);
    expect(fitPhoneTileHeight(1, availW, availH)).toBe(Math.floor(availW / TILE_ASPECT));
  });
});

describe("fitTiles", () => {
  // Guards the desktop path against the phone work above: the two share constants,
  // so a change to one is a change to both.
  it("never returns less than the legibility floor", () => {
    expect(fitTiles(5, 300, 200)).toBe(MIN_TILE_WIDTH_PX);
  });

  it("fits the tiles it returns inside the space it was given", () => {
    const availW = 1200;
    const availH = 700;
    for (let count = 1; count <= 5; count++) {
      const tile = fitTiles(count, availW, availH);
      // The best column count for this tile width must actually fit both ways.
      const cols = Math.max(1, Math.floor((availW + TILE_GAP_PX) / (tile + TILE_GAP_PX)));
      const rows = Math.ceil(count / cols);
      expect(rows * (tile / TILE_ASPECT) + TILE_GAP_PX * (rows - 1)).toBeLessThanOrEqual(availH + 1);
    }
  });
});
