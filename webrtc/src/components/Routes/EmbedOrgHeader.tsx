// The bar at the top of every page the MoreInLaw app opens from a law office's site: that office's
// logo and name, so people can tell which organization they are in. This runs when the user opens
// any page from the app's menu; if it shows "MoreInLaw" or the wrong office's name or logo, the
// office's directory name or uploaded branding is missing or not loaded. The app may draw this bar
// itself (`org_header=app`), and then nothing shows here.

import { Box, Typography } from "@mui/material";
import BrandGlyph from "../Misc/BrandGlyph";
import { useOrgName } from "../States/BrandingState";
import { appDrawsOrgHeader } from "./embedChrome";

export default function EmbedOrgHeader() {
  const name = useOrgName();
  if (appDrawsOrgHeader()) return null;
  return (
    <Box
      component="header"
      sx={(t) => ({
        height: 64,
        px: 2.5,
        display: "flex",
        alignItems: "center",
        gap: 1.25,
        bgcolor: t.palette.brand.desk,
        borderBottom: `1px solid ${t.palette.divider}`,
        color: "primary.main",
      })}
    >
      <BrandGlyph size={30} color="currentColor" />
      <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 600, color: "primary.main" }}>
        {name}
      </Typography>
    </Box>
  );
}
