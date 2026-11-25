// Arranges the call's video tiles on a phone: one big picture alone or for two,
// a two-across grid from three people up. If faces are cut off or a tile is missing on
// a phone, look here. This runs when the user joins a call on a phone or someone joins
// or leaves; they would report "I can't see everyone" or "my own video covers the other person".

export interface PhoneTiles {
  columns: 1 | 2;
  /** Tile indexes that span both columns. */
  wide: number[];
  /** Self floats as a small corner tile instead of taking a grid cell. */
  pip: boolean;
}

// Two across rather than one per row: faces sit in the middle of the picture, so a half-width
// tile crops only the sides of wide video, and a stacked column left five people at thumbnail size.
export const phoneTiles = (count: number): PhoneTiles =>
  count <= 2
    ? { columns: 1, wide: [], pip: count === 2 }
    : { columns: 2, wide: count % 2 ? [0] : [], pip: false };

/** The dark pill laid over a phone call's video for its time, recording and head count. */
export const PHONE_CHIP_SX = {
  display: "inline-flex", alignItems: "center", gap: 0.75, height: 28, px: 1.25, borderRadius: "14px",
  bgcolor: "rgba(0,0,0,0.45)", backdropFilter: "blur(8px)", color: "#fff", fontSize: 12.5, fontWeight: 500, whiteSpace: "nowrap",
} as const;
