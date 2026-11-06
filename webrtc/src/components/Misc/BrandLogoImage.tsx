// The firm's uploaded logo, put on a dark rounded plate when it is mostly white so it stays
// visible on light pages. If it goes wrong a white logo is invisible on the page.
// This runs wherever the app shows the firm's logo: top bars, About, badge card, Branding.

import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import type { SxProps, Theme } from "@mui/material/styles";
import { measureLogo } from "./logoContrast";

export default function BrandLogoImage({
  src, height, maxWidth, sx,
}: { src: string; height: number; maxWidth?: number; sx?: SxProps<Theme> }) {
  const [plate, setPlate] = useState(false);

  useEffect(() => {
    let cancelled = false;
    measureLogo(src).then((light) => { if (!cancelled) setPlate(light); });
    return () => { cancelled = true; };
  }, [src]);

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
      sx={{ display: "inline-flex", alignItems: "center", bgcolor: "#1F2937", borderRadius: 1, px: 0.75, py: 0.375, flexShrink: 0, ...sx }}
    >
      {img}
    </Box>
  );
}
