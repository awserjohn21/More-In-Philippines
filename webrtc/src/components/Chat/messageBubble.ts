// The colour of your own messages in the client and lawyer Messages pages: a solid bubble in the
// Host's accent colour, with white or dark text, whichever reads. If your own chat bubbles look
// hard to read or the wrong colour, this is where that is decided.
import { darken, getContrastRatio, lighten, type Theme } from "@mui/material/styles";

const LIGHT_INK = "#FFFFFF";
const DARK_INK = "#102D37";
const READABLE = 4.5;

/**
 * Background and text for your own message bubble. A Host can pick any accent, and a mid-tone
 * one reaches 4.5:1 with neither ink, so the bubble steps away from the accent only as far as
 * the text needs, keeping it as close to the brand as it can.
 */
export function ownBubbleColors(theme: Theme): { bgcolor: string; color: string } {
  const accent = theme.palette.primary.main;
  const color = getContrastRatio(LIGHT_INK, accent) >= getContrastRatio(DARK_INK, accent) ? LIGHT_INK : DARK_INK;
  let bgcolor = accent;
  for (let k = 0.1; getContrastRatio(color, bgcolor) < READABLE && k < 1; k += 0.1) {
    bgcolor = color === LIGHT_INK ? darken(accent, k) : lighten(accent, k);
  }
  return { bgcolor, color };
}
