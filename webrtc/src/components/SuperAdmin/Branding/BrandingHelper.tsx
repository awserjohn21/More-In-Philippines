import { Box, Typography } from "@mui/material";
import PaperMascot from "../../Mascot/PaperMascot";
import { mascotSx, useBoop } from "../../Mascot/mascotMotion";
import { brandingTip, type BrandingHelperState } from "./brandingTip";

/** The paper mascot, offering the next branding tip. Tapping it boops it, as on the status pages. */
export default function BrandingHelper(props: BrandingHelperState) {
  const { booping, boop } = useBoop();
  return (
    <Box
      data-testid="branding-helper"
      sx={{
        display: "flex", alignItems: "center", gap: 1.5, mb: 2,
        // Same disc and fallbacks as StatusPage: the cream mascot needs contrast on a cream page.
        "--halo": (t) => (t.palette.mode === "dark" ? t.palette.brand?.surface2 ?? "#1C3138" : t.palette.brand?.surfaceRaise ?? "#EBDCCB"),
        "--floor": (t) => (t.palette.mode === "dark" ? "rgba(0,0,0,0.45)" : "rgba(16,45,55,0.18)"),
      }}
    >
      <Box
        component="button"
        type="button"
        onClick={boop}
        aria-label="Boop the mascot"
        sx={{
          flex: "0 0 auto", background: "none", border: 0, p: 0, cursor: "pointer", borderRadius: 4,
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
          ...mascotSx,
          "& svg": { ...mascotSx["& svg"], width: 96 },
        }}
      >
        <PaperMascot mood="helper" booping={booping} />
      </Box>
      {/* Speech bubble; its tail points back at the mascot. */}
      <Box
        sx={{
          position: "relative", flex: 1, minWidth: 0, px: 1.5, py: 1.25, borderRadius: 2,
          bgcolor: "background.default", border: "1px solid", borderColor: "divider",
          "&::before": {
            content: '""', position: "absolute", left: -7, top: "50%", width: 12, height: 12,
            bgcolor: "background.default", borderLeft: "1px solid", borderBottom: "1px solid",
            borderColor: "divider", transform: "translateY(-50%) rotate(45deg)",
          },
        }}
      >
        <Typography variant="body2" aria-live="polite">{brandingTip(props)}</Typography>
      </Box>
    </Box>
  );
}
