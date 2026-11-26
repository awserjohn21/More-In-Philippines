import {
  MIN_TILE_WIDTH_PX,
  TILE_ASPECT,
  TILE_GAP_PX,
  fitTileGrid,
  fitTiles,
} from "../../components/Video/tileGeometry";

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