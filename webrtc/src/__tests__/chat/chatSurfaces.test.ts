/**
 * The Messages pages separate their parts by tone instead of lines, so each tone has to stay
 * distinguishable from its neighbour and keep text readable, in both modes.
 */
import { getContrastRatio, getLuminance } from "@mui/material/styles";
import { buildTheme } from "../../theme";
import { chatSurfaces } from "../../components/Chat/chatSurfaces";

const light = buildTheme("light");
const dark = buildTheme("dark");

const between = (value: string, a: string, b: string) => {
	const [lo, hi] = [getLuminance(a), getLuminance(b)].sort((x, y) => x - y);
	const l = getLuminance(value);
	return l > lo && l < hi;
};

test("light sidebar sits between the parchment ground and white paper", () => {
	const { background } = light.palette;
	expect(between(chatSurfaces(light).sidebar, background.default, background.paper)).toBe(true);
});

test("dark sidebar sits between the dark ground and the dark paper", () => {
	const { background } = dark.palette;
	expect(between(chatSurfaces(dark).sidebar, background.default, background.paper)).toBe(true);
});

test.each([
	["light", light],
	["dark", dark],
])("the open row stands apart from the sidebar in %s mode", (_mode, theme) => {
	const s = chatSurfaces(theme);
	expect(s.selected).not.toBe(s.sidebar);
	expect(s.hover).not.toBe(s.sidebar);
	expect(s.hover).not.toBe(s.selected);
});

test.each([
	["light", light],
	["dark", dark],
])("their bubble keeps body text at 4.5:1 in %s mode", (_mode, theme) => {
	expect(getContrastRatio(theme.palette.text.primary, chatSurfaces(theme).theirBubble)).toBeGreaterThanOrEqual(4.5);
});

test.each([
	["light", light],
	["dark", dark],
])("the header shadow is present in %s mode", (_mode, theme) => {
	expect(chatSurfaces(theme).headerShadow).toMatch(/\d+px .*rgba\(/);
});
