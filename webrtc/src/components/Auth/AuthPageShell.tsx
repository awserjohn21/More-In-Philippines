import { Link } from "react-router-dom";
import { Box, Button, Card, CardContent, Typography } from "@mui/material";
import { alpha, keyframes } from "@mui/material/styles";
import BalanceIcon from "@mui/icons-material/Balance";
import ArrowBackIosNewIcon from "@mui/icons-material/ArrowBackIosNew";

// Matches theme.ts's light-mode brand.gold/goldBright and primary.main — hardcoded
// rather than read via useTheme() because every auth page renders under the app's
// root lightTheme regardless of the user's dark-mode preference (that toggle only
// applies inside AuthenticatedThemeProvider, post-login), and reading through
// useTheme() here would crash any test that renders this shell without a full
// ThemeProvider (several auth tests render bare, relying on MUI's default theme).
const GOLD = "#A9752A";
const GOLD_BRIGHT = "#E7B84F";
const TERRACOTTA = "#8C5C46";
const SAGE = "#5FA97F";

// Slow, gentle drift for the ambient background orbs — three different paths/
// durations so they don't feel mechanically synced. Kept to translate+opacity
// (no blur filter, which repaints far more expensively) and disabled entirely
// under prefers-reduced-motion via each orb's own sx below.
const driftA = keyframes`
  0%, 100% { transform: translate(0, 0) scale(1); }
  50%      { transform: translate(4%, -6%) scale(1.08); }
`;
const driftB = keyframes`
  0%, 100% { transform: translate(0, 0) scale(1); }
  50%      { transform: translate(-5%, 5%) scale(1.05); }
`;
const driftC = keyframes`
  0%, 100% { transform: translate(0, 0) scale(1); }
  50%      { transform: translate(3%, 4%) scale(1.1); }
`;
const breathe = keyframes`
  0%, 100% { opacity: 0.55; }
  50%      { opacity: 1; }
`;

/**
 * Shared header + warm-gradient body + centered card for every unauthenticated auth
 * screen (login, signup). Extracted from UnifiedLogin so the two pages can't drift
 * visually — the same dark header and gradient must appear on both.
 *
 * The body carries a few large, soft, slow-drifting color washes (in the same
 * gold/terracotta/sage hues used elsewhere in the theme) behind the card, for
 * a subtle sense of life without competing with the form itself.
 */
export default function AuthPageShell({
  children,
  maxWidth = 460,
}: {
  children: React.ReactNode;
  maxWidth?: number;
}) {
  const orbSx = (
    color: string,
    size: number,
    position: { top?: string; bottom?: string; left?: string; right?: string },
    animation: ReturnType<typeof keyframes>,
    duration: string,
  ) => ({
    position: "absolute" as const,
    width: size,
    height: size,
    borderRadius: "50%",
    background: `radial-gradient(circle, ${alpha(color, 0.4)} 0%, ${alpha(color, 0)} 70%)`,
    animation: `${animation} ${duration} ease-in-out infinite`,
    willChange: "transform",
    pointerEvents: "none" as const,
    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
    ...position,
  });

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
          position: "relative",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          p: 2,
          background: "radial-gradient(circle at 28% 22%, #EEE1CE 0%, #DCC4A2 55%, #C7A984 100%)",
        }}
      >
        {/* Ambient color washes — slow-drifting, theme-matched (gold/terracotta/sage),
            purely decorative and behind the card (zIndex 0 vs. the card's implicit 1). */}
        <Box sx={orbSx(GOLD, 420, { top: "-8%", left: "-6%" }, driftA, "22s")} />
        <Box sx={orbSx(TERRACOTTA, 360, { bottom: "-10%", right: "-4%" }, driftB, "26s")} />
        <Box sx={orbSx(SAGE, 300, { top: "55%", left: "62%" }, driftC, "19s")} />
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(circle at 72% 78%, ${alpha(GOLD_BRIGHT, 0.35)} 0%, transparent 60%)`,
            animation: `${breathe} 9s ease-in-out infinite alternate`,
            pointerEvents: "none",
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
          }}
        />

        <Card sx={{ position: "relative", zIndex: 1, maxWidth, width: "100%", borderRadius: 3, boxShadow: "0 20px 50px rgba(0,0,0,0.18)" }}>
          <CardContent sx={{ p: { xs: 3, sm: 5 } }}>{children}</CardContent>
        </Card>
      </Box>
    </Box>
  );
}
