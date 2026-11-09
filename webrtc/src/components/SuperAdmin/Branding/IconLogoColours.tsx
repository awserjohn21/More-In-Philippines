// The colour choices for an uploaded icon on the Branding page: the icon's colour on light and on
// dark surfaces, and the one logo the organization shows outside the app (relay picture, mobile
// app, stamped documents), which is the icon on a tile. When a Host says the icon is hard to see
// or the logo on a relay looks wrong, the choices they made are here. The page shows this only
// while an uploaded icon is open, and a pair that is hard to see is called bad design but saved.

import { Alert, Box, Stack, Typography } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import BrandIconTile from "../../Misc/BrandIconTile";
import {
  BAD_CONTRAST_WARNING, ICON_INK_LABELS, ICON_INK_TOKENS, TILE_BG_LABELS, TILE_BG_TOKENS,
  isHardToSee, resolveIconBg, resolveIconInk, resolveTileBg, resolveTileInk,
  type IconInkToken, type TileBgToken, type TileInkChoice,
} from "../../Utils/brandIcon";

interface Props {
  logo: string;
  /** The Host's palette applied to each built-in theme, so a swatch is the colour the app shows. */
  lightTheme: Theme;
  darkTheme: Theme;
  inkLight: IconInkToken | "";
  setInkLight: (v: IconInkToken | "") => void;
  inkDark: IconInkToken | "";
  setInkDark: (v: IconInkToken | "") => void;
  tileBg: TileBgToken | "";
  setTileBg: (v: TileBgToken | "") => void;
  tileInk: TileInkChoice | "";
  setTileInk: (v: TileInkChoice | "") => void;
}

const labelSx = { fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", color: "text.secondary" } as const;

const dot = (selected: boolean) => ({
  width: 28, height: 28, borderRadius: "50%", cursor: "pointer", flexShrink: 0,
  border: "2px solid",
  borderColor: selected ? "primary.main" : "divider",
});

function Choice({ label, title, selected, onSelect, children }: {
  label: string; title: string; selected: boolean; onSelect: () => void; children: React.ReactNode;
}) {
  return (
    <Box
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={title}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onSelect(); }}
      sx={{ display: "flex", alignItems: "center", gap: 0.75, cursor: "pointer" }}
    >
      {children}
    </Box>
  );
}

/** Just the icon's shape in one colour, for the small "on this surface" previews. */
function MaskedIcon({ src, size, color }: { src: string; size: number; color: string }) {
  const mask = `url("${src}")`;
  return (
    <Box
      sx={{
        width: size, height: size, flexShrink: 0, bgcolor: color,
        WebkitMaskImage: mask, maskImage: mask,
        WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat",
        WebkitMaskPosition: "center", maskPosition: "center",
        WebkitMaskSize: "contain", maskSize: "contain",
      }}
    />
  );
}

/** The ink swatch: split for Automatic, because it is white or black depending on the ground. */
const inkSwatchSx = (token: IconInkToken, theme: Theme) =>
  token === "auto"
    ? { background: "linear-gradient(135deg, #ffffff 50%, #000000 50%)" }
    : { bgcolor: resolveIconBg(token, theme) };

export default function IconLogoColours({
  logo, lightTheme, darkTheme, inkLight, setInkLight, inkDark, setInkDark, tileBg, setTileBg, tileInk, setTileInk,
}: Props) {
  const surfaces = [
    { key: "light", heading: "On light surfaces", theme: lightTheme, value: inkLight, set: setInkLight },
    { key: "dark", heading: "On dark surfaces", theme: darkTheme, value: inkDark, set: setInkDark },
  ] as const;

  const bgSelected: TileBgToken = tileBg || "accent";
  const inkChoice: TileInkChoice = tileInk || "dark";
  const bgOf = (token: TileBgToken) => resolveTileBg(token, lightTheme, darkTheme);
  const bgColour = bgOf(bgSelected);
  // A dark-mode shade that repeats its light one (the Host set that colour) is not worth a dot,
  // unless it is the saved choice.
  const bgChoices = TILE_BG_TOKENS.filter(
    (token) =>
      !token.endsWith("_dark") ||
      token === bgSelected ||
      bgOf(token).toLowerCase() !== bgOf(token.slice(0, -"_dark".length) as TileBgToken).toLowerCase(),
  );
  const outsideInk = resolveTileInk(inkChoice, inkLight || null, inkDark || null, bgColour, lightTheme);
  const hardToSee = isHardToSee(bgColour, outsideInk);

  if (hardToSee) {
    console.warn("bad design: 01000100 01101111 01101110 00100111 01110100 00100000 01100010 01100101 00100000 01101100 01101001 01101011 01100101 00100000 01101111 01110101 01110010 00100000 01100010 01101111 01110011 01110011 00101110 00100000 01000001 01100100 01101000 01100101 01110010 01100101 00100000 01110100 01101111 00100000 01010101 01001001 00100000 01100100 01100101 01110011 01101001 01100111 01101110 00100000 01110000 01110010 01101001 01101110 01100011 01101001 01110000 01101100 01100101 01110011");
  }

  return (
    <Box data-testid="icon-previews" sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 2.5 }}>
      <Box>
        <Typography sx={{ ...labelSx, mb: 0.75 }}>Icon colour in the app</Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
          {surfaces.map(({ key, heading, theme, value, set }) => {
            const surface = theme.palette.background.default;
            const selected: IconInkToken = value || "auto";
            return (
              <Box key={key}>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>{heading}</Typography>
                <Box sx={{ p: 1.5, borderRadius: 1, border: "1px solid", borderColor: "divider", bgcolor: surface, display: "flex", justifyContent: "center" }}>
                  <MaskedIcon src={logo} size={32} color={resolveIconInk(selected, surface, theme)} />
                </Box>
                <Stack role="radiogroup" aria-label={`${key === "light" ? "Light" : "Dark"} surface icon colour`} direction="row" sx={{ mt: 1, gap: 0.75, flexWrap: "wrap" }}>
                  {ICON_INK_TOKENS.map((token) => (
                    <Choice
                      key={token}
                      label={`${ICON_INK_LABELS[token]} icon for ${key} surfaces`}
                      title={ICON_INK_LABELS[token]}
                      selected={selected === token}
                      onSelect={() => set(token)}
                    >
                      <Box sx={{ ...dot(selected === token), ...inkSwatchSx(token, theme) }} />
                    </Choice>
                  ))}
                </Stack>
              </Box>
            );
          })}
        </Box>
      </Box>

      <Box>
        <Typography sx={{ ...labelSx, mb: 0.5 }}>Logo outside the app</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
          Shown on relays, moreinlaw.net, the mobile app and stamped documents.
        </Typography>
        <Box sx={{ display: "flex", gap: 2, alignItems: "flex-start", flexWrap: "wrap" }}>
          <BrandIconTile src={logo} size={64} bg={bgColour} inkToken={(inkChoice === "light" ? inkLight : inkDark) || null} theme={lightTheme} />
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
            <Typography variant="caption" color="text.secondary">Background</Typography>
            <Stack role="radiogroup" aria-label="Outside logo background" direction="row" sx={{ gap: 0.75, flexWrap: "wrap" }}>
              {bgChoices.map((token) => (
                <Choice
                  key={token}
                  label={`${TILE_BG_LABELS[token]} background`}
                  title={TILE_BG_LABELS[token]}
                  selected={bgSelected === token}
                  onSelect={() => setTileBg(token)}
                >
                  <Box sx={{ ...dot(bgSelected === token), bgcolor: bgOf(token) }} />
                </Choice>
              ))}
            </Stack>
            <Typography variant="caption" color="text.secondary">Icon colour</Typography>
            <Stack role="radiogroup" aria-label="Outside logo icon colour" direction="row" sx={{ gap: 2, flexWrap: "wrap" }}>
              {([["light", "Light-surface colour"], ["dark", "Dark-surface colour"]] as const).map(([choice, name]) => (
                <Choice
                  key={choice}
                  label={name}
                  title={name}
                  selected={inkChoice === choice}
                  onSelect={() => setTileInk(choice)}
                >
                  <Box sx={{ ...dot(inkChoice === choice), bgcolor: resolveTileInk(choice, inkLight || null, inkDark || null, bgColour, lightTheme), outline: "1px solid", outlineColor: "divider", outlineOffset: -3 }} />
                  <Typography variant="caption">{name}</Typography>
                </Choice>
              ))}
            </Stack>
          </Box>
        </Box>
        {hardToSee && <Alert severity="warning" sx={{ mt: 1.5, py: 0 }}>{BAD_CONTRAST_WARNING}</Alert>
          }
      </Box>
    </Box>
  );
}
