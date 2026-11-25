/**
 * How the gallery sizes one participant tile.
 *
 * Extracted from `VideoConference` for the same reason as `stageSizing`: these are
 * pure arithmetic rules whose mistakes surface as a slightly odd layout rather than
 * an error, and neither is reachable from a test while it lives inside a component
 * that imports PeerJS. As free functions they can be asserted directly.
 *
 * Tiles were once sized by width alone (flex-basis + aspect-ratio), so their height
 * was whatever the aspect ratio implied and nothing bounded it: alone in a room the
 * single tile grew to the full column width and overflowed the stage band, while
 * with several participants they split the row by width and left the band's spare
 * height unused. Fitting to both dimensions fixes the two symptoms at once.
 */

export const TILE_GAP_PX = 8;      // theme.spacing(1), matching the container's gap
export const STAGE_GUTTER_PX = 24; // the stage band's own bottom padding (p: 3)
export const MIN_TILE_WIDTH_PX = 200;
export const TILE_ASPECT = 16 / 9;

/**
 * Which column counts a room of `count` may use. Two and five are fixed because the best-fit
 * answer surprised people: two stacked on a short stage, five became one long row. Every other
 * size takes whichever grid gives the largest tiles.
 */
const columnChoices = (count: number): number[] => {
  if (count === 2) return [2];
  if (count === 5) return [3];
  return Array.from({ length: count }, (_, i) => i + 1);
};

/**
 * Widest tile that lets `count` 16:9 tiles fit inside availW × availH, and the column count it
 * was fitted for. The caller needs the columns as well as the width: a wide, short stage is wide
 * enough for more tiles per row than the fit assumed, so without narrowing the row to
 * `cols` tiles the wrap would put five tiles on one line.
 */
export const fitTileGrid = (count: number, availW: number, availH: number) => {
  let best = { tileWidth: 0, cols: 1 };
  for (const cols of columnChoices(count)) {
    const rows = Math.ceil(count / cols);
    const byWidth = (availW - TILE_GAP_PX * (cols - 1)) / cols;
    const byHeight = ((availH - TILE_GAP_PX * (rows - 1)) / rows) * TILE_ASPECT;
    const width = Math.min(byWidth, byHeight);
    if (width > best.tileWidth) best = { tileWidth: width, cols };
  }
  // Never shrink below legibility; the container scrolls instead.
  return { tileWidth: Math.max(Math.floor(best.tileWidth), MIN_TILE_WIDTH_PX), cols: best.cols };
};

export const fitTiles = (count: number, availW: number, availH: number) =>
  fitTileGrid(count, availW, availH).tileWidth;
