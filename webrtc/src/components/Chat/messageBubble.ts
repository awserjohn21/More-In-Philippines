// The colour of your own messages in the client and lawyer Messages pages: a pale champagne in
// light mode and a deep gold-brown in dark mode, both tinted from the brand gold so a Host's
// highlight colour still shows. If your own chat bubbles look hard to read or the wrong colour,
// this is where that is decided.
import { alpha, darken, lighten, type Theme } from "@mui/material/styles";

// The light-mode brand gold, for a theme without this app's `brand` palette.
const FALLBACK_GOLD = "#A9752A";

/**
 * Background and edge for your own message bubble. A tint, not the gold itself: solid gold put
 * the message text at 3.6:1 in light mode and 2:1 in dark. These amounts keep it above 4.5:1
 * for any Host highlight colour, black and white included.
 */
export function ownBubbleColors(theme: Theme): { bgcolor: string; borderColor: string } {
  const gold = theme.palette.brand?.gold ?? FALLBACK_GOLD;
  return {
    bgcolor: theme.palette.mode === "dark" ? darken(gold, 0.65) : lighten(gold, 0.7),
    borderColor: alpha(gold, 0.35),
  };
}
