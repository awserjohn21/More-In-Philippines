// The firm's uploaded logo, changed only where it would vanish against what it sits on: a white
// logo on a light page, a black or dark brand-coloured logo on a dark one. A transparent logo is
// then drawn as its shape in a colour that stands out; any other logo goes on a contrasting plate.
// If it goes wrong a logo is invisible on the page.
// This runs wherever the app shows the firm's logo: top bars, About, badge card, Branding.

import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { useTheme, type SxProps, type Theme } from "@mui/material/styles";
import { logoHasClearBackground, measureLogo, plateFor, type Surface } from "./logoContrast";
import { BrandIconMask } from "./BrandIconTile";
import { iconInk } from "../Utils/brandIcon";

const PLATE_BG: Record<Surface, string> = { dark: "#1F2937", light: "#F3F4F6" };
const SURFACE_BG: Record<Surface, string> = { light: "#ffffff", dark: "#111827" };

export default function BrandLogoImage({
  src, height, maxWidth, surface, ink, sx,
}: {
  src: string;
  height: number;
  maxWidth?: number;
  /** The background the logo sits on, when it is not the theme's (e.g. a fixed preview box). */
  surface?: Surface;
  /** The colour a transparent logo is redrawn in where it would vanish; white or black by contrast
   *  when not given. */
  ink?: string;
  sx?: SxProps<Theme>;
}) {
  const theme = useTheme();
  const [luminance, setLuminance] = useState<number | null>(null);
  const [clear, setClear] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setClear(false);
    measureLogo(src).then((l) => { if (!cancelled) setLuminance(l); });
    logoHasClearBackground(src).then((c) => { if (!cancelled) setClear(c); });
    return () => { cancelled = true; };
  }, [src]);

  const ground = surface ?? theme.palette.mode;
  const plate = plateFor(luminance, ground);
  const imgSx = { height, maxWidth: maxWidth ?? height * 5, objectFit: "contain", display: "block", flexShrink: 0 } as const;
  if (!plate) return <Box component="img" src={src} alt="" sx={{ ...imgSx, ...sx }} />;
  if (clear) {
    // The hidden image keeps the logo's own size and aspect; the shape is drawn over it.
    return (
      <Box sx={{ position: "relative", display: "inline-flex", flexShrink: 0, ...sx }}>
        <Box component="img" src={src} alt="" sx={{ ...imgSx, visibility: "hidden" }} />
        <Box sx={{ position: "absolute", inset: 0 }}>
          <BrandIconMask src={src} size="100%" color={ink ?? iconInk(SURFACE_BG[ground])} testId="logo-shape" />
        </Box>
      </Box>
    );
  }
  return (
    <Box
      data-testid="logo-plate"
      data-plate={plate}
      sx={{ display: "inline-flex", alignItems: "center", bgcolor: PLATE_BG[plate], borderRadius: 1, px: 0.75, py: 0.375, flexShrink: 0, ...sx }}
    >
      <Box component="img" src={src} alt="" sx={imgSx} />
    </Box>
  );
}
