import { Link } from "react-router-dom";
import { Box, Button, Card, CardContent, Typography } from "@mui/material";
import { alpha, keyframes } from "@mui/material/styles";
import ArrowBackIosNewIcon from "@mui/icons-material/ArrowBackIosNew";
import BrandGlyph from "../Misc/BrandGlyph";
import { useProductName, DEFAULT_PRODUCT_NAME } from "../States/BrandingState";

// Matches theme.ts's light-mode brand.gold — hardcoded rather than read via
// useTheme() because every auth page renders under the app's root lightTheme
// regardless of the user's dark-mode preference (that toggle only applies inside
// AuthenticatedThemeProvider, post-login), and reading through useTheme() here
// would crash any test that renders this shell without a full ThemeProvider
// (several auth tests render bare, relying on MUI's default theme).

// Each hairline drifts along its own rotated axis — the rotation is baked into
// every keyframe step (not left as a static transform alongside an animated
// one) since a CSS `transform` animation replaces the whole property, not just
// the piece that changes. Four distinct angles/speeds/delays give the parallax
// read (slower + fainter = further back) rather than four lines moving in lockstep.
const hairlineDrift = (angleDeg: number, travel: number) => keyframes`
  0%, 100% { transform: translate(${-travel}%, ${-travel * 0.35}%) rotate(${angleDeg}deg); }
  50%      { transform: translate(${travel}%, ${travel * 0.35}%) rotate(${angleDeg}deg); }
`;

type Hairline = { top: string; angle: number; travel: number; opacity: number; duration: string; delay: string };

const HAIRLINES: Hairline[] = [
  { top: "18%", angle: -8, travel: 5, opacity: 0.22, duration: "34s", delay: "0s" },
  { top: "42%", angle: 4, travel: 4, opacity: 0.16, duration: "40s", delay: "-6s" },
  { top: "64%", angle: -4, travel: 6, opacity: 0.2, duration: "30s", delay: "-14s" },
  { top: "83%", angle: 7, travel: 5, opacity: 0.14, duration: "44s", delay: "-9s" },
];

/**
 * Shared header + warm-gradient body + centered card for every unauthenticated auth
 * screen (login, signup). Extracted from UnifiedLogin so the two pages can't drift
 * visually — the same dark header and gradient must appear on both.
 *
 * The body carries a few faint, slow-drifting gold hairlines behind the card — a
 * quiet nod to the Balance icon / ledger-line motif rather than a purely abstract
 * effect, at different depths/speeds for a subtle parallax feel.
 */
export default function AuthPageShell({
  children,
  maxWidth = 460,
}: {
  children: React.ReactNode;
  maxWidth?: number;
}) {
  const name = useProductName();
  // The unbranded wordmark has always been two words; only a real brand replaces it.
  const displayName = name === DEFAULT_PRODUCT_NAME ? "AUTO DRAFTER" : name.toUpperCase();

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <Box
        sx={{
          // brand.sidebar/onDark, the same pair the dashboard chrome uses — NOT text.primary.
          // applyBranding rewrites the brand tokens and never touches text.primary, so this
          // header was the one piece of chrome a Host's colour could not reach. Guarded, since
          // palette.brand is absent from MUI's default theme that bare tests render under.
          bgcolor: (t) => t.palette.brand?.sidebar ?? t.palette.text.primary,
          color: (t) => t.palette.brand?.onDark ?? t.palette.background.paper,
          px: { xs: 2, sm: 4 },
          py: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <BrandGlyph size={26} />
          <Box>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.15rem", letterSpacing: "0.1em", lineHeight: 1.2 }}>
              {displayName}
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
            // Derived from the header's own ink, not hardcoded white: a Host may pick a light
            // sidebar, which makes onDark dark and would leave a white outline invisible.
            borderColor: (t) => alpha(t.palette.brand?.onDark ?? t.palette.background.paper, 0.35),
            borderRadius: 5,
            textTransform: "uppercase",
            fontSize: "0.78rem",
            letterSpacing: "0.08em",
            px: 3.5,
            py: 1,
            "&:hover": {
              borderColor: (t) => alpha(t.palette.brand?.onDark ?? t.palette.background.paper, 0.6),
              bgcolor: (t) => alpha(t.palette.brand?.onDark ?? t.palette.background.paper, 0.06),
            },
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
          // Every stop is a real theme value: background.default through brand.band to
          // brand.desk — the same ground the landing page and Browse Attorneys sit on, so
          // arriving at login from either doesn't read as a different surface.
          //
          // These were the literal hex values those tokens happened to hold, which meant this
          // page alone ignored dark mode and any Host branding — the comment claimed theme
          // values while the code hardcoded them.
          // Optional access with the built-in values as fallbacks. `palette.brand` is this
          // app's extension and is absent from MUI's default theme, which is what a test
          // rendering this shell bare gets — reading it unguarded crashed those suites. The
          // real app always supplies it, so branding still applies where it matters.
          background: (t) =>
            `radial-gradient(circle at 28% 22%, ${t.palette.background?.default ?? "#F7EDE4"} 0%, ${t.palette.brand?.band ?? "#EFE2D5"} 55%, ${t.palette.brand?.desk ?? "#E2D2BF"} 100%)`,
        }}
      >
        {/* Fine gold hairlines, slow parallax drift — purely decorative, behind the
            card (zIndex 0 vs. the card's explicit 1). */}
        {HAIRLINES.map((line, i) => (
          <Box
            key={i}
            sx={{
              position: "absolute",
              top: line.top,
              left: "-30%",
              width: "160%",
              height: "1px",
              // brand.gold, not a private constant: applyBranding rewrites that token, so the
              // hairlines follow a Host's highlight colour instead of staying MIL - Online's.
              background: (t) =>
                `linear-gradient(90deg, transparent 0%, ${alpha(t.palette.brand?.gold ?? "#A9752A", line.opacity)} 50%, transparent 100%)`,
              animation: `${hairlineDrift(line.angle, line.travel)} ${line.duration} ease-in-out infinite`,
              animationDelay: line.delay,
              willChange: "transform",
              pointerEvents: "none",
              "@media (prefers-reduced-motion: reduce)": { animation: "none" },
            }}
          />
        ))}

        <Card sx={{ position: "relative", zIndex: 1, maxWidth, width: "100%", borderRadius: 3, boxShadow: "0 20px 50px rgba(0,0,0,0.18)" }}>
          <CardContent sx={{ p: { xs: 3, sm: 5 } }}>{children}</CardContent>
        </Card>
      </Box>
    </Box>
  );
}
