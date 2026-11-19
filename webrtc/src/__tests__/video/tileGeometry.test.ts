import {
  MIN_TILE_HEIGHT_PX,
  MIN_TILE_WIDTH_PX,
  TILE_ASPECT,
  TILE_GAP_PX,
  fitPhoneTileHeight,
  fitTileGrid,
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

describe("fitTileGrid", () => {
  // Two people stacked on a short desktop stage gave slightly larger tiles than side by side,
  // so a 900x560 stage stacked them one above the other. People expect a two-person call to
  // read left to right, so two tiles always share a row.
  it("puts two tiles side by side even where stacking would make them larger", () => {
    expect(fitTileGrid(2, 900, 560)).toEqual({ tileWidth: 446, cols: 2 });
    expect(fitTiles(2, 900, 560)).toBe(446);
  });

  // Five tiles used to become a single row of five on a very wide, short stage. Three over two
  // is the arrangement people expect, so five is always three columns.
  it("always lays five tiles out as three over two", () => {
    expect(fitTileGrid(5, 1200, 700)).toEqual({ tileWidth: 394, cols: 3 });
    expect(fitTileGrid(5, 2400, 500)).toEqual({ tileWidth: 437, cols: 3 });
  });

  it("still picks the best column count for the other room sizes", () => {
    expect(fitTileGrid(1, 1200, 700).cols).toBe(1);
    expect(fitTileGrid(4, 1200, 700).cols).toBe(2);
  });

  it("returns the same width fitTiles does", () => {
    for (let count = 1; count <= 5; count++) {
      expect(fitTiles(count, 1200, 700)).toBe(fitTileGrid(count, 1200, 700).tileWidth);
    }
  });
});
