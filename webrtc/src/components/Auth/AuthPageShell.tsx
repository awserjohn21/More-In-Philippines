import { Link } from "react-router-dom";
import { Box, Button, Card, CardContent, Typography } from "@mui/material";
import BalanceIcon from "@mui/icons-material/Balance";
import ArrowBackIosNewIcon from "@mui/icons-material/ArrowBackIosNew";

/**
 * Shared header + warm-gradient body + centered card for every unauthenticated auth
 * screen (login, signup). Extracted from UnifiedLogin so the two pages can't drift
 * visually — the same dark header and gradient must appear on both.
 */
export default function AuthPageShell({
  children,
  maxWidth = 460,
}: {
  children: React.ReactNode;
  maxWidth?: number;
}) {
  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <Box
        sx={{
          bgcolor: "text.primary",
          color: "background.paper",
          px: { xs: 2, sm: 4 },
          py: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <BalanceIcon sx={{ fontSize: 26 }} />
          <Box>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.15rem", letterSpacing: "0.1em", lineHeight: 1.2 }}>
              AUTO DRAFTER
            </Typography>
            <Typography variant="caption" sx={{ letterSpacing: "0.2em", opacity: 0.65, display: "block", fontSize: "0.62rem" }}>
              SECURE SIGN IN
            </Typography>
          </Box>
        </Box>
        <Button
          component={Link}
          to="/"
          variant="outlined"
          startIcon={<ArrowBackIosNewIcon sx={{ fontSize: "0.8rem !important" }} />}
          sx={{
            color: "inherit",
            borderColor: "rgba(255,255,255,0.35)",
            borderRadius: 5,
            textTransform: "uppercase",
            fontSize: "0.78rem",
            letterSpacing: "0.08em",
            px: 3.5,
            py: 1,
            "&:hover": { borderColor: "rgba(255,255,255,0.6)", bgcolor: "rgba(255,255,255,0.06)" },
          }}
        >
          Back to site
        </Button>
      </Box>

      <Box
        sx={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          p: 2,
          background: "radial-gradient(circle at 28% 22%, #EEE1CE 0%, #DCC4A2 55%, #C7A984 100%)",
        }}
      >
        <Card sx={{ maxWidth, width: "100%", borderRadius: 3, boxShadow: "0 20px 50px rgba(0,0,0,0.18)" }}>
          <CardContent sx={{ p: { xs: 3, sm: 5 } }}>{children}</CardContent>
        </Card>
      </Box>
    </Box>
  );
}
