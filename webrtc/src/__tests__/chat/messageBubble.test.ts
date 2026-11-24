import { getContrastRatio } from "@mui/material/styles";

import { applyBranding, darkTheme, lightTheme } from "../../theme";
import { ownBubbleColors } from "../../components/Chat/messageBubble";

// Your own messages in the 1:1 Messages pages are a solid bubble in the Host's accent. A Host can
// pick any accent, pale or near-black, and the message text on it must still reach 4.5:1.
const READABLE = 4.5;
const HOST_ACCENTS = ["#000000", "#FFFFFF", "#F1E9D2", "#2E5E4E", "#B5872B", "#5B9BB8"];

describe.each([
  ["light", lightTheme],
  ["dark", darkTheme],
])("own message bubble in %s mode", (_mode, theme) => {
  it("keeps the message text readable", () => {
    const { bgcolor, color } = ownBubbleColors(theme);
    expect(getContrastRatio(color, bgcolor)).toBeGreaterThanOrEqual(READABLE);
  });

  it.each(HOST_ACCENTS)("stays readable under a Host accent of %s", (accent) => {
    const { bgcolor, color } = ownBubbleColors(applyBranding(theme, { accent_color: accent }));
    expect(getContrastRatio(color, bgcolor)).toBeGreaterThanOrEqual(READABLE);
  });

  it("is the Host's accent itself when that already reads", () => {
    const branded = applyBranding(theme, { accent_color: "#2E5E4E" });
    expect(ownBubbleColors(branded).bgcolor.toLowerCase()).toBe("#2e5e4e");
  });
});
