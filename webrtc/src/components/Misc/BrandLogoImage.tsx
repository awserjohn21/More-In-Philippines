// The firm's uploaded logo, put on a contrasting plate only where it would vanish: a white logo on
// a dark plate in light mode, a black logo on a light plate in dark mode, otherwise shown as is.
// If it goes wrong a logo is invisible on the page.
// This runs wherever the app shows the firm's logo: top bars, About, badge card, Branding.

import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { useTheme, type SxProps, type Theme } from "@mui/material/styles";
import { measureLogo, plateFor, type LogoTone, type Surface } from "./logoContrast";

const PLATE_BG: Record<Surface, string> = { dark: "#1F2937", light: "#F3F4F6" };

export default function BrandLogoImage({
  src, height, maxWidth, surface, sx,
}: {
  src: string;
  height: number;
  maxWidth?: number;
  /** The background the logo sits on, when it is not the theme's (e.g. a fixed preview box). */
  surface?: Surface;
  sx?: SxProps<Theme>;
}) {
  const theme = useTheme();
  const [tone, setTone] = useState<LogoTone>("neutral");

  useEffect(() => {
    let cancelled = false;
    measureLogo(src).then((t) => { if (!cancelled) setTone(t); });
    return () => { cancelled = true; };
  }, [src]);

  const plate = plateFor(tone, surface ?? theme.palette.mode);
  const img = (
    <Box
      component="img"
      src={src}
      alt=""
      sx={{ height, maxWidth: maxWidth ?? height * 5, objectFit: "contain", display: "block", flexShrink: 0, ...(plate ? {} : sx) }}
    />
  );
  if (!plate) return img;
  return (
    <Box
      data-testid="logo-plate"
      data-plate={plate}
      sx={{ display: "inline-flex", alignItems: "center", bgcolor: PLATE_BG[plate], borderRadius: 1, px: 0.75, py: 0.375, flexShrink: 0, ...sx }}
    >
      {img}
    </Box>
  );
}
