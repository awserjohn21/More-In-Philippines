import { getContrastRatio } from "@mui/material/styles";

import { applyBranding, darkTheme, lightTheme } from "../../theme";
import { ownBubbleColors } from "../../components/Chat/messageBubble";

// Your own messages in the 1:1 Messages pages sit on a tint of the brand gold. Solid gold put the
// light-mode text at 3.6:1 and dark-mode text at 2:1, under the 4.5:1 normal text needs.
const READABLE = 4.5;
const HOST_HIGHLIGHTS = ["#000000", "#FFFFFF", "#B5872B"];

describe.each([
  ["light", lightTheme],
  ["dark", darkTheme],
])("own message bubble in %s mode", (_mode, theme) => {
  it("keeps the message text readable", () => {
    expect(getContrastRatio(theme.palette.text.primary, ownBubbleColors(theme).bgcolor)).toBeGreaterThanOrEqual(READABLE);
  });

  it.each(HOST_HIGHLIGHTS)("stays readable under a Host highlight of %s", (highlight) => {
    const branded = applyBranding(theme, { highlight_color: highlight });
    expect(getContrastRatio(branded.palette.text.primary, ownBubbleColors(branded).bgcolor)).toBeGreaterThanOrEqual(READABLE);
  });

  it("follows the Host's highlight colour", () => {
    const branded = applyBranding(theme, { highlight_color: "#2A6E8C" });
    expect(ownBubbleColors(branded).bgcolor).not.toBe(ownBubbleColors(theme).bgcolor);
  });
});
