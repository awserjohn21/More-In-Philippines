import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Box, IconButton, Typography } from "@mui/material";
import { keyframes, useTheme } from "@mui/material/styles";
import EmojiPeopleIcon from "@mui/icons-material/EmojiPeople";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import { PLACEHOLDER_MEDIA_CAPTIONS } from "./placeholderMedia";

const mediaModules = import.meta.glob<string>(
  "../../assets/misc/*.{jpg,jpeg,png,webp}",
  { eager: true, import: "default" }
);

const media = Object.entries(mediaModules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([path, src]) => {
    const filename = path.split("/").pop() ?? path;
    return { filename, src, caption: PLACEHOLDER_MEDIA_CAPTIONS[filename] };
  });

const VISITOR_STEP = 28;
const VISITOR_WIDTH = 44;
// Long walkway so future photos have room further down the hall.
const SCENE_WIDTH = 2200;
const WALL_PARALLAX = 0.65; // background layer moves slower than the floor
const ROPE_POST_SPACING = 300;
const ROPE_POST_POSITIONS = Array.from(
  { length: Math.floor(SCENE_WIDTH / ROPE_POST_SPACING) + 1 },
  (_, i) => i * ROPE_POST_SPACING
);
const HANDRAIL_BRACKET_SPACING = 220;
const HANDRAIL_BRACKET_POSITIONS = Array.from(
  { length: Math.floor(SCENE_WIDTH / HANDRAIL_BRACKET_SPACING) + 1 },
  (_, i) => i * HANDRAIL_BRACKET_SPACING
);

const walkCycle = keyframes`
  0% { transform: translateY(0) rotate(0deg); }
  25% { transform: translateY(-5px) rotate(-9deg); }
  50% { transform: translateY(0) rotate(0deg); }
  75% { transform: translateY(-5px) rotate(9deg); }
  100% { transform: translateY(0) rotate(0deg); }
`;

const jumpArc = keyframes`
  0% { transform: translateY(0); }
  40% { transform: translateY(-24px); }
  100% { transform: translateY(0); }
`;

/**
 * Blank standalone page — an intentionally empty canvas/template.
 * Clicking anywhere returns to the landing page; clicking the content area
 * does not (so the slot stays usable for whatever gets dropped in here).
 */
export default function Placeholder() {
  const navigate = useNavigate();
  const theme = useTheme();
  const viewportRef = useRef<HTMLDivElement>(null);
  const walkTimeout = useRef<number | undefined>(undefined);
  const jumpTimeout = useRef<number | undefined>(undefined);

  const [viewportWidth, setViewportWidth] = useState(1100);
  const [visitorX, setVisitorX] = useState(0);
  const [facing, setFacing] = useState<"left" | "right">("right");
  const [isWalking, setIsWalking] = useState(false);
  const [isJumping, setIsJumping] = useState(false);
  const [ropeDropped, setRopeDropped] = useState(false);
  const [lightsOut, setLightsOut] = useState(false);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setViewportWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function moveVisitor(dir: -1 | 1) {
    setFacing(dir < 0 ? "left" : "right");
    setVisitorX((prev) => Math.max(0, Math.min(SCENE_WIDTH - VISITOR_WIDTH, prev + dir * VISITOR_STEP)));
    setIsWalking(true);
    window.clearTimeout(walkTimeout.current);
    walkTimeout.current = window.setTimeout(() => setIsWalking(false), 220);
  }

  const jumpVisitor = useCallback(() => {
    setIsJumping((prev) => {
      if (prev) return prev;
      window.clearTimeout(jumpTimeout.current);
      jumpTimeout.current = window.setTimeout(() => setIsJumping(false), 450);
      return true;
    });
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        moveVisitor(e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        jumpVisitor();
      } else if (e.key === "l" || e.key === "L") {
        setLightsOut((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(walkTimeout.current);
      window.clearTimeout(jumpTimeout.current);
    };
  }, [jumpVisitor]);

  const maxCamera = Math.max(0, SCENE_WIDTH - viewportWidth);
  const cameraX = Math.max(0, Math.min(maxCamera, visitorX - viewportWidth / 2 + VISITOR_WIDTH / 2));
  const travel = Math.max(1, SCENE_WIDTH - VISITOR_WIDTH);
  const glarePct = (visitorX / travel) * 100;

  const ropeColor = theme.palette.practiceAreas.criminal;
  const goldColor = theme.palette.mode === "dark" ? theme.palette.brand.goldBright : theme.palette.brand.gold;
  const ropeSag = ropeDropped ? 19 : 15;

  return (
    <Box
      onClick={() => navigate("/")}
      sx={{
        minHeight: "100vh",
        bgcolor: lightsOut ? "#05070a" : "brand.desk",
        color: "text.primary",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        gap: 3,
        p: 3,
        cursor: "pointer",
        transition: "background-color 300ms ease",
      }}
    >
      {media.length === 0 ? (
        <Box
          onClick={(e) => e.stopPropagation()}
          sx={{
            width: 220,
            height: 220,
            borderRadius: 3,
            border: "1px dashed",
            borderColor: "divider",
            bgcolor: "brand.card",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "text.secondary",
            cursor: "default",
          }}
        >
          <Typography variant="overline">Drop art here</Typography>
        </Box>
      ) : (
        <>
          {/* Entrance plaque */}
          <Box onClick={(e) => e.stopPropagation()} sx={{ cursor: "default", textAlign: "center" }}>
            <Typography
              variant="overline"
              sx={{ display: "block", letterSpacing: "0.4em", color: "text.secondary", fontSize: "0.65rem" }}
            >
              Exhibition
            </Typography>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1.5, mt: 0.5 }}>
              <AccountBalanceIcon sx={{ color: "brand.gold", fontSize: { xs: 24, sm: 30 } }} />
              <Typography
                variant="h4"
                sx={{
                  fontStyle: "italic",
                  color: "brand.gold",
                  letterSpacing: "0.03em",
                  fontSize: { xs: "1.9rem", sm: "2.6rem" },
                }}
              >
                The Gallery
              </Typography>
            </Box>
          </Box>

          <Box
            ref={viewportRef}
            onClick={(e) => e.stopPropagation()}
            sx={{
              position: "relative",
              width: "100%",
              maxWidth: 1100,
              overflow: "hidden",
              cursor: "default",
            }}
          >
            {/* Touch/click controls — arrow keys don't exist on mobile */}
            <IconButton
              aria-label="walk left"
              onClick={(e) => {
                e.stopPropagation();
                moveVisitor(-1);
              }}
              sx={{
                position: "absolute",
                left: 4,
                bottom: { xs: 20, sm: 28 },
                zIndex: 2,
                bgcolor: "brand.card",
                border: "1px solid",
                borderColor: "brand.gold",
                opacity: 0.85,
                "&:hover": { opacity: 1, bgcolor: "brand.card" },
              }}
              size="small"
            >
              <ChevronLeftIcon />
            </IconButton>
            <IconButton
              aria-label="walk right"
              onClick={(e) => {
                e.stopPropagation();
                moveVisitor(1);
              }}
              sx={{
                position: "absolute",
                right: 4,
                bottom: { xs: 20, sm: 28 },
                zIndex: 2,
                bgcolor: "brand.card",
                border: "1px solid",
                borderColor: "brand.gold",
                opacity: 0.85,
                "&:hover": { opacity: 1, bgcolor: "brand.card" },
              }}
              size="small"
            >
              <ChevronRightIcon />
            </IconButton>
            <IconButton
              aria-label="jump"
              onClick={(e) => {
                e.stopPropagation();
                jumpVisitor();
              }}
              sx={{
                position: "absolute",
                left: "50%",
                bottom: { xs: 20, sm: 28 },
                transform: "translateX(-50%)",
                zIndex: 2,
                bgcolor: "brand.card",
                border: "1px solid",
                borderColor: "brand.gold",
                opacity: 0.85,
                "&:hover": { opacity: 1, bgcolor: "brand.card" },
              }}
              size="small"
            >
              <KeyboardArrowUpIcon />
            </IconButton>

            <Box
              sx={{
                position: "relative",
                filter: lightsOut ? "brightness(0.32) contrast(1.1)" : "none",
                transition: "filter 300ms ease",
              }}
            >
              {/* Background layer — ceiling + wall, pans slower than the floor */}
              <Box
                sx={{
                  position: "relative",
                  width: SCENE_WIDTH,
                  transform: `translateX(${-cameraX * WALL_PARALLAX}px)`,
                  transition: "transform 150ms linear",
                }}
              >
                {/* Ceiling cove line */}
                <Box
                  sx={{
                    height: 10,
                    width: SCENE_WIDTH,
                    background: (t) => `linear-gradient(to bottom, ${t.palette.divider}, transparent)`,
                    opacity: 0.7,
                  }}
                />

                {/* Wall — frames hung along the hall, room left for more down the line */}
                <Box sx={{ display: "flex", alignItems: "flex-end", gap: { xs: 5, sm: 10 }, pl: { xs: 3, sm: 6 }, pb: 3 }}>
                  {media.map(({ filename, src, caption }) => (
                    <Box
                      key={filename}
                      sx={{ display: "flex", flexDirection: "column", alignItems: "center", flex: "0 0 auto" }}
                    >
                      <Box sx={{ position: "relative" }}>
                        {/* Spotlight glow */}
                        <Box
                          sx={{
                            position: "absolute",
                            top: -16,
                            left: "50%",
                            transform: "translateX(-50%)",
                            width: 90,
                            height: 40,
                            borderRadius: "50%",
                            bgcolor: "brand.goldBright",
                            opacity: lightsOut ? 0.65 : 0.28,
                            filter: "blur(16px)",
                            pointerEvents: "none",
                            transition: "opacity 300ms ease",
                          }}
                        />
                        {/* Lamp housing */}
                        <Box
                          sx={{
                            position: "absolute",
                            top: -10,
                            left: "50%",
                            transform: "translateX(-50%)",
                            width: 18,
                            height: 8,
                            borderRadius: "2px 2px 8px 8px",
                            bgcolor: (t) =>
                              t.palette.mode === "dark" ? t.palette.brand.goldBright : t.palette.brand.gold,
                          }}
                        />
                        {/* Gilt frame */}
                        <Box
                          sx={{
                            position: "relative",
                            p: "9px",
                            borderRadius: "3px",
                            cursor: "zoom-in",
                            background: (t) =>
                              `linear-gradient(135deg, ${t.palette.brand.gold}, ${t.palette.brand.goldBright} 45%, ${t.palette.brand.gold})`,
                            boxShadow: (t) => t.shadows[6],
                            transition: "transform 220ms ease, box-shadow 220ms ease",
                            "&:hover": {
                              transform: "translateY(-5px) scale(1.03)",
                              boxShadow: (t) =>
                                `${t.shadows[16]}, 0 0 24px 2px ${
                                  t.palette.mode === "dark" ? "rgba(231,184,79,0.35)" : "rgba(169,117,42,0.30)"
                                }`,
                            },
                          }}
                        >
                          {/* Mat */}
                          <Box sx={{ position: "relative", p: 1.5, bgcolor: "brand.card", borderRadius: "1px" }}>
                            <Box
                              component="img"
                              src={src}
                              alt={caption ?? ""}
                              sx={{
                                display: "block",
                                width: { xs: 210, sm: 240 },
                                aspectRatio: "4 / 5",
                                objectFit: "cover",
                                filter: "grayscale(20%) sepia(10%)",
                              }}
                            />
                            {/* Glass glare — position tied to how far the visitor has walked */}
                            <Box
                              sx={{
                                position: "absolute",
                                inset: "12px",
                                pointerEvents: "none",
                                mixBlendMode: "overlay",
                                backgroundImage:
                                  "linear-gradient(115deg, transparent 30%, rgba(255,255,255,0.4) 45%, transparent 60%)",
                                backgroundSize: "260% 260%",
                                backgroundPosition: `${glarePct}% 50%`,
                                transition: "background-position 150ms linear",
                              }}
                            />
                          </Box>
                        </Box>
                      </Box>
                      {/* Placard */}
                      {caption && (
                        <Box
                          sx={{
                            mt: 1.5,
                            px: 2,
                            py: 1,
                            borderTop: "1px solid",
                            borderColor: (t) =>
                              t.palette.mode === "dark" ? t.palette.brand.goldBright : t.palette.brand.gold,
                          }}
                        >
                          <Typography
                            variant="overline"
                            sx={{ display: "block", color: "text.secondary", letterSpacing: "0.3em", fontSize: "0.6rem" }}
                          >
                            Portrait
                          </Typography>
                          <Typography
                            variant="h6"
                            sx={{ fontStyle: "italic", color: "text.primary", fontSize: { xs: "1.15rem", sm: "1.35rem" } }}
                          >
                            {caption}
                          </Typography>
                        </Box>
                      )}
                    </Box>
                  ))}
                </Box>
              </Box>

              {/* Foreground layer — dado rail, rope, floor; pans at full speed with the visitor */}
              <Box
                sx={{
                  position: "relative",
                  width: SCENE_WIDTH,
                  transform: `translateX(${-cameraX}px)`,
                  transition: "transform 150ms linear",
                }}
              >
                {/* Dado rail — a wall-mounted brass handrail beneath the frames */}
                <Box sx={{ position: "relative", height: 16, width: SCENE_WIDTH }}>
                  <Box
                    sx={{
                      position: "absolute",
                      top: 5,
                      left: 0,
                      right: 0,
                      height: 6,
                      borderRadius: 1,
                      background: (t) =>
                        `linear-gradient(to bottom, ${t.palette.brand.goldBright}, ${t.palette.brand.gold} 55%, ${t.palette.brand.goldBright})`,
                      boxShadow: (t) => t.shadows[2],
                    }}
                  />
                  {HANDRAIL_BRACKET_POSITIONS.map((x) => (
                    <Box
                      key={x}
                      sx={{
                        position: "absolute",
                        left: x,
                        top: 0,
                        width: 4,
                        height: 16,
                        bgcolor: goldColor,
                        opacity: 0.9,
                        transform: "translateX(-50%)",
                        borderRadius: "1px",
                      }}
                    />
                  ))}
                </Box>

                {/* Rail — velvet rope strung between stanchion posts; click to unhook it */}
                <Box
                  onClick={(e) => {
                    e.stopPropagation();
                    setRopeDropped((prev) => !prev);
                  }}
                  sx={{ position: "relative", height: 30, width: SCENE_WIDTH, cursor: "pointer" }}
                >
                  <svg
                    viewBox={`0 0 ${SCENE_WIDTH} 20`}
                    preserveAspectRatio="none"
                    width={SCENE_WIDTH}
                    height="100%"
                    style={{ display: "block", position: "absolute", top: 0, left: 0 }}
                  >
                    <path
                      d={ROPE_POST_POSITIONS.slice(0, -1)
                        .map((x, i) => {
                          const next = ROPE_POST_POSITIONS[i + 1];
                          const mid = (x + next) / 2;
                          return `M${x},6 Q${mid},${ropeSag} ${next},6`;
                        })
                        .join(" ")}
                      stroke={ropeColor}
                      strokeWidth={2}
                      fill="none"
                      strokeLinecap="round"
                      style={{ transition: "d 300ms ease" }}
                    />
                  </svg>
                  {ROPE_POST_POSITIONS.map((x) => (
                    <Box
                      key={x}
                      sx={{
                        position: "absolute",
                        left: x,
                        top: 0,
                        transform: "translateX(-50%)",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                      }}
                    >
                      <Box sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: goldColor }} />
                      <Box sx={{ width: 3, height: 16, bgcolor: goldColor, borderRadius: 1 }} />
                    </Box>
                  ))}
                </Box>

                {/* Floor — the visitor walks here, in front of the rail */}
                <Box
                  sx={{
                    position: "relative",
                    height: { xs: 104, sm: 136 },
                    width: SCENE_WIDTH,
                    bgcolor: "brand.band",
                    backgroundImage: (t) =>
                      `repeating-linear-gradient(to right, transparent 0 96px, ${t.palette.divider} 96px 97px)`,
                    borderTop: "3px solid",
                    borderColor: "brand.gold",
                    boxShadow: (t) => `inset 0 3px 0 ${t.palette.divider}`,
                    overflow: "hidden",
                  }}
                >
                  <Box
                    sx={{
                      position: "absolute",
                      left: visitorX,
                      top: 6,
                      transition: "left 90ms linear",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      transform: `scaleX(${facing === "left" ? -1 : 1})`,
                    }}
                  >
                    <EmojiPeopleIcon
                      sx={{
                        fontSize: { xs: 48, sm: 68 },
                        color: "text.primary",
                        animation: isJumping
                          ? `${jumpArc} 450ms ease-out`
                          : isWalking
                          ? `${walkCycle} 560ms ease-in-out infinite`
                          : "none",
                      }}
                    />
                    <Box
                      sx={{
                        width: { xs: 26, sm: 34 },
                        height: { xs: 6, sm: 7 },
                        mt: "-4px",
                        borderRadius: "50%",
                        bgcolor: "common.black",
                        opacity: 0.18,
                      }}
                    />
                    {/* Reflection on the gallery floor */}
                    <EmojiPeopleIcon
                      sx={{
                        fontSize: { xs: 36, sm: 48 },
                        color: "text.primary",
                        opacity: 0.15,
                        filter: "blur(2px)",
                        transform: "scaleY(-1)",
                        mt: "-4px",
                      }}
                    />
                  </Box>
                </Box>
              </Box>
            </Box>
          </Box>

          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
            use ← → to walk, space to jump
          </Typography>
        </>
      )}
      <Typography variant="overline" color="text.secondary">
        Nothing to see here
      </Typography>
      <Typography variant="caption" color="text.secondary">
        click anywhere to go back
      </Typography>
    </Box>
  );
}
