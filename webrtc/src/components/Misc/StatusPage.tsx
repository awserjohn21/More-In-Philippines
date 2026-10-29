import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import PaperMascot from "../Mascot/PaperMascot";
import { mascotSx, useBoop } from "../Mascot/mascotMotion";
import type { StatusFace } from "../Mascot/mascotFaces";

interface StatusPageProps {
  code: 403 | 404 | 500 | 503;
  face: StatusFace;
  title: string;
  body: string;
  actions?: ReactNode;
  /** A small extra line under the body. */
  note?: ReactNode;
  /** Centre in the whole viewport. Leave off inside a parent that already sizes it. */
  fill?: boolean;
}

/** One layout for every status page. It takes no router, so the error boundary, which sits
 *  above the Router, can use it too. */
export default function StatusPage({ code, face, title, body, actions, note, fill = false }: StatusPageProps) {
  const { booping, boop } = useBoop();
  return (
    <Box
      sx={{
        display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        textAlign: "center", flexGrow: 1, minHeight: fill ? "100vh" : undefined,
        gap: 0.75, px: 3, py: { xs: 6, md: 10 },
        // The cream mascot disappears on a cream page, so a soft disc sits behind it.
        // Fallbacks matter: the error boundary can render when the theme provider itself failed.
        "--halo": (theme) => (theme.palette.mode === "dark" ? theme.palette.brand?.surface2 ?? "#1C3138" : theme.palette.brand?.surfaceRaise ?? "#EBDCCB"),
        "--prop-ink": (theme) => (theme.palette.mode === "dark" ? "#F1E9D2" : "#1A1210"),
        "--floor": (theme) => (theme.palette.mode === "dark" ? "rgba(0,0,0,0.45)" : "rgba(16,45,55,0.18)"),
      }}
    >
      <Box
        component="button"
        type="button"
        onClick={boop}
        aria-label="Boop the mascot"
        sx={{
          background: "none", border: 0, p: 0, cursor: "pointer", borderRadius: 4,
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
          ...mascotSx,
        }}
      >
        <PaperMascot mood={face} booping={booping} />
      </Box>
      <Typography
        variant="overline"
        sx={{ color: "text.secondary", letterSpacing: "0.16em", fontFamily: '"DM Mono", ui-monospace, monospace' }}
      >
        Error {code}
      </Typography>
      <Typography variant="h4" component="h1" sx={{ fontWeight: 600, textWrap: "balance" }}>
        {title}
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ maxWidth: "36ch" }}>
        {body}
      </Typography>
      {note}
      {actions && <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1.25, mt: 2.5 }}>{actions}</Box>}
    </Box>
  );
}
