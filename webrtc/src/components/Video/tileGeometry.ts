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

/** The same legibility limit read as a height, because that is the dimension a
 *  single column competes over. Derived, so the two can never drift apart. */
export const MIN_TILE_HEIGHT_PX = Math.round(MIN_TILE_WIDTH_PX / TILE_ASPECT);

/** Widest tile that lets `count` 16:9 tiles fit inside availW × availH. */
export const fitTiles = (count: number, availW: number, availH: number) => {
  let tileWidth = 0;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const byWidth = (availW - TILE_GAP_PX * (cols - 1)) / cols;
    const byHeight = ((availH - TILE_GAP_PX * (rows - 1)) / rows) * TILE_ASPECT;
    tileWidth = Math.max(tileWidth, Math.min(byWidth, byHeight));
  }
  // Never shrink below legibility; the container scrolls instead.
  return Math.max(Math.floor(tileWidth), MIN_TILE_WIDTH_PX);
};

/**
 * Tallest tile that lets `count` of them stack inside `availH` in one column.
 *
 * Phones keep one tile per row — two at phone width are illegible — so the grid
 * search in `fitTiles` has nothing to search and only the vertical fit matters.
 * Without this the tiles were sized by width alone: a full-column 16:9 tile is
 * ~184px on a 360px phone, so a full five-person room needed ~950px inside a band
 * that has ~630px, and the excess fell out of the gallery (which had no overflow at
 * all on phones) into the body band — scrolling the whole room, control bar
 * included, rather than the participant list.
 */
export const fitPhoneTileHeight = (count: number, availW: number, availH: number) => {
  const byHeight = (availH - TILE_GAP_PX * (count - 1)) / count;
  // Never taller than its own 16:9 height at full width, or the tile letterboxes.
  const byWidth = availW / TILE_ASPECT;
  return Math.max(Math.floor(Math.min(byHeight, byWidth)), MIN_TILE_HEIGHT_PX);
};
