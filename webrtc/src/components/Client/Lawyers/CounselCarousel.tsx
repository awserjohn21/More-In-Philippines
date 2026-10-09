import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Card,
  CardContent,
  Typography,
  Avatar,
  Button,
  IconButton,
  Skeleton,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { SimplePool, nip19 } from "nostr-tools";
import api from "../../Utils/apiClient";
import { reachableProfileRelays, resolveDisplayName } from "../../Utils/NostrUtilsGlobal";
import { directoryLawyerName } from "../../Utils/npubDisplay";

interface Counsel {
  id: string;
  npub: string;
  name: string;
  image: string;
  location: string;
  isPlaceholder?: boolean;
  /** Whether this lawyer has an active (non-revoked) verified-lawyer badge (`account_badges`). */
  hasBadge?: boolean;
}

type Phase = "loading" | "fallback" | "loaded";

const PLACEHOLDERS: Counsel[] = Array.from({ length: 4 }, (_, i) => ({
  id: `ph-${i + 1}`,
  npub: "",
  name: "Verified Counsel",
  location: "",
  image: "",
  isPlaceholder: true,
}));

// 3D layered showcase geometry — one active card front-and-center, neighbors
// flanking left/right, shifted outward + scaled down + stacked behind by
// z-index. Only the transform math wraps circularly; `counsel` itself is
// never cloned/duplicated to fake the infinite loop.
const CARD_W = 340;
const CARD_H = 300;
const CARD_SPACING = 230;
const VISIBLE_RANGE = 2;
const SCALE_STEP = 0.16;
const TRANSITION = "transform 620ms cubic-bezier(0.22, 1, 0.36, 1), opacity 620ms cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * Landing "counsel storefront": a 3D layered center-showcase carousel of real
 * approved lawyers (fetched from `/db_api/lawyers`, enriched with Nostr kind-0
 * metadata — same source as `LawyersPreview`). Card content matches the design
 * mockup (photo-left header, gradient top-bar, uppercase CTA) but shows only
 * backed data: photo, name, city. Fabricated mockup fields (availability pill,
 * practice tags, distance, category chips) are intentionally omitted until the
 * backend supplies them. "Book consultation" routes to `/lawyers` — the same
 * destination as the top nav's "Browse Attorneys" — rather than straight to
 * `/book/:lawyerId`, so a landing-page visitor picks (and gets full details
 * on) a real attorney from the directory before hitting the booking flow.
 *
 * Navigation is continuous/circular via modulo arithmetic over a single
 * `activeIndex` — clicking either arrow endlessly advances/retreats without
 * ever hitting an edge, and without duplicating any entry in `counsel`.
 */
export default function CounselCarousel() {
  const navigate = useNavigate();
  const theme = useTheme();
  // Mobile pass: narrower card + tighter spacing so neighbor cards don't
  // overflow the viewport width on phones (the fixed 340px desktop card is
  // wider than most phone screens on its own, before any peek offset).
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const cardW = isMobile ? 260 : CARD_W;
  const cardSpacing = isMobile ? 170 : CARD_SPACING;
  const visibleRange = isMobile ? 1 : VISIBLE_RANGE;
  const [counsel, setCounsel] = useState<Counsel[]>([]);
  const [phase, setPhase] = useState<Phase>("loading");
  const [activeIndex, setActiveIndex] = useState(0);
  const pausedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    const fetchCounsel = async () => {
      try {
        const resp = await api.get("/db_api/lawyers");
        if (cancelled) return;

        const raw: { id: number; npub: string; has_badge?: boolean; nostr_display_name?: string | null; verified_name?: string | null }[] = resp.data ?? [];
        if (raw.length === 0) {
          setCounsel(PLACEHOLDERS);
          setPhase("fallback");
          return;
        }

        const initial: Counsel[] = raw.map((l) => ({
          id: String(l.id),
          npub: l.npub,
          name: directoryLawyerName(l),
          image: "",
          location: "",
          hasBadge: l.has_badge,
        }));
        setCounsel(initial);
        setPhase("loaded");

        // Enrich with Nostr kind-0 profiles
        const pool = new SimplePool();
        const authors = initial
          .map((l) => {
            try {
              const { type, data } = nip19.decode(l.npub);
              return type === "npub" ? (data as string) : null;
            } catch {
              return null;
            }
          })
          .filter((pk): pk is string => pk !== null);

        if (authors.length === 0) return;

        const relays = await reachableProfileRelays();
        const newestAt = new Map<string, number>();
        const sub = pool.subscribeMany(
          relays,
          { kinds: [0], authors },
          {
            onevent: (event) => {
              if (cancelled) return;
              // Several relays can return different edits of one profile; the newest must win.
              if (event.created_at < (newestAt.get(event.pubkey) ?? -1)) return;
              newestAt.set(event.pubkey, event.created_at);
              try {
                const meta = JSON.parse(event.content);
                setCounsel((prev) =>
                  prev.map((l) => {
                    try {
                      const { data: pk } = nip19.decode(l.npub);
                      if (pk !== event.pubkey) return l;
                    } catch {
                      return l;
                    }
                    return {
                      ...l,
                      name: resolveDisplayName(meta) || meta.username || l.name,
                      image: meta.picture || meta.profileUrl || l.image,
                      location: meta.address || l.location,
                    };
                  })
                );
              } catch {
                // malformed metadata — skip
              }
            },
            oneose: () => sub.close(),
          }
        );

        setTimeout(() => {
          sub.close();
          pool.close(relays);
        }, 8000);
      } catch {
        if (!cancelled) {
          setCounsel(PLACEHOLDERS);
          setPhase("fallback");
        }
      }
    };

    fetchCounsel();
    return () => { cancelled = true; };
  }, []);

  // Reset to the front card whenever the roster itself changes (e.g. fallback
  // → loaded), so the showcase never opens on a stale/out-of-range index.
  useEffect(() => {
    setActiveIndex(0);
  }, [phase]);

  const n = counsel.length;

  const goPrev = useCallback(() => {
    if (n === 0) return;
    setActiveIndex((i) => ((i - 1) % n + n) % n);
  }, [n]);

  const goNext = useCallback(() => {
    if (n === 0) return;
    setActiveIndex((i) => (i + 1) % n);
  }, [n]);

  // Auto-advance one card at a time; wraps endlessly via the same modulo
  // math as the arrows. Pauses on hover and respects prefers-reduced-motion.
  useEffect(() => {
    if (n <= 1) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const id = setInterval(() => {
      if (pausedRef.current) return;
      setActiveIndex((i) => (i + 1) % n);
    }, 4000);
    return () => clearInterval(id);
  }, [n]);

  const arrowSx = {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    zIndex: 200,
    bgcolor: "rgba(255,255,255,0.08)",
    border: "1px solid rgba(247,237,228,0.28)",
    color: "background.default",
    backdropFilter: "blur(6px)",
    transition: "background-color 200ms ease, border-color 200ms ease, transform 200ms ease",
    "&:hover": { bgcolor: "rgba(255,255,255,0.16)", borderColor: "rgba(247,237,228,0.5)" },
  } as const;

  const stageSx = {
    position: "relative",
    width: "100%",
    minHeight: CARD_H + 40,
  } as const;

  const renderCardContent = (c: Counsel) => (
    <CardContent sx={{ p: 3, pt: 3.5, display: "flex", flexDirection: "column", flexGrow: 1, height: "100%" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
        <Avatar
          variant="rounded"
          src={c.image || undefined}
          alt={c.name}
          sx={{
            width: 56,
            height: 56,
            borderRadius: 2,
            bgcolor: c.isPlaceholder ? "primary.main" : "brand.band",
            color: c.isPlaceholder ? "common.white" : "primary.main",
          }}
        >
          {c.isPlaceholder ? <AccountCircleIcon /> : c.name.charAt(0).toUpperCase()}
        </Avatar>
        <Typography
          variant="h6"
          sx={{
            fontWeight: 600, lineHeight: 1.2, wordBreak: "break-word",
            display: "flex", alignItems: "center", gap: 0.5,
          }}
        >
          {c.name}
          {c.hasBadge && (
            <Box
              component="img"
              src="/badges/badge.svg"
              alt="Certified MoreInLawyer"
              sx={{ width: 20, height: 20, flexShrink: 0 }}
            />
          )}
        </Typography>
      </Box>

      {c.location && (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, mt: 2 }}
        >
          <PlaceOutlinedIcon sx={{ fontSize: 16 }} /> {c.location}
        </Typography>
      )}

      <Box sx={{ mt: "auto", pt: 2.5 }}>
        <Button
          variant="contained"
          fullWidth
          disabled={c.isPlaceholder}
          onClick={() => navigate("/lawyers")}
          sx={{ textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em", borderRadius: 999 }}
        >
          Book consultation
        </Button>
      </Box>
    </CardContent>
  );

  return (
    <Box
      sx={stageSx}
      onMouseEnter={() => { pausedRef.current = true; }}
      onMouseLeave={() => { pausedRef.current = false; }}
    >
      {n > 1 && (
        <>
          <IconButton
            aria-label="Previous counsel"
            sx={{ ...arrowSx, left: { xs: -6, md: -22 } }}
            onClick={goPrev}
          >
            <ChevronLeftIcon />
          </IconButton>
          <IconButton
            aria-label="Next counsel"
            sx={{ ...arrowSx, right: { xs: -6, md: -22 } }}
            onClick={goNext}
          >
            <ChevronRightIcon />
          </IconButton>
        </>
      )}

      {/* Clips peeking neighbor cards at the viewport edge instead of letting
          them push the page into horizontal scroll on narrow screens — scoped
          to just the card fan-out, not the whole stage, so the nav arrows
          (siblings, positioned slightly outside this box) aren't clipped too. */}
      <Box sx={{ position: "relative", width: "100%", height: CARD_H, overflow: "hidden" }}>
        {phase === "loading"
          ? [0, 1, 2].map((offset) => {
              // Static 3-slot fan (center + one each side) while data loads —
              // same offset math as the real cards, just not index-driven yet.
              const signed = offset === 0 ? 0 : offset === 1 ? -1 : 1;
              const abs = Math.abs(signed);
              return (
                <Card
                  key={offset}
                  elevation={0}
                  sx={{
                    position: "absolute",
                    top: "50%",
                    left: "50%",
                    width: cardW,
                    maxWidth: "88vw",
                    height: CARD_H,
                    bgcolor: "brand.card",
                    borderRadius: 4,
                    border: "1px solid",
                    borderColor: "divider",
                    transform: `translate(-50%, -50%) translateX(${signed * cardSpacing}px) scale(${1 - abs * SCALE_STEP})`,
                    zIndex: 100 - abs,
                    opacity: 1 - abs * 0.35,
                  }}
                >
                  <CardContent sx={{ p: 3, pt: 3.5 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
                      <Skeleton variant="rounded" width={56} height={56} />
                      <Box sx={{ flex: 1 }}>
                        <Skeleton variant="text" width="80%" height={26} />
                        <Skeleton variant="text" width="50%" />
                      </Box>
                    </Box>
                    <Skeleton variant="text" width="45%" sx={{ mt: 2 }} />
                    <Skeleton variant="rounded" width="100%" height={40} sx={{ mt: 2 }} />
                  </CardContent>
                </Card>
              );
            })
          : counsel.map((c, i) => {
              // Shortest signed circular distance from the active index —
              // this is what makes navigation wrap endlessly with no dead
              // end, using only index math, never a duplicated data array.
              let offset = i - activeIndex;
              offset = ((offset % n) + n) % n;
              if (offset > n / 2) offset -= n;

              const abs = Math.abs(offset);
              const isActive = offset === 0;
              const visible = abs <= visibleRange;

              return (
                <Card
                  key={c.id}
                  elevation={0}
                  sx={{
                    position: "absolute",
                    top: "50%",
                    left: "50%",
                    width: cardW,
                    maxWidth: "88vw",
                    height: CARD_H,
                    bgcolor: "brand.card",
                    borderRadius: 4,
                    border: "1px solid",
                    borderColor: isActive ? "primary.main" : "divider",
                    boxShadow: isActive ? 6 : 1,
                    overflow: "hidden",
                    transition: TRANSITION,
                    transform: `translate(-50%, -50%) translateX(${offset * cardSpacing}px) scale(${Math.max(0.55, 1 - abs * SCALE_STEP)})`,
                    zIndex: 100 - abs,
                    opacity: visible ? Math.max(0.25, 1 - abs * 0.35) : 0,
                    // Every card on screen is usable, not just the middle one. A card that is
                    // legible but inert reads as broken rather than as decoration — the
                    // neighbours were rendered at 65% opacity and silently swallowed clicks.
                    // Only the genuinely hidden ones stay inert.
                    pointerEvents: visible ? "auto" : "none",
                    cursor: isActive ? "default" : "pointer",
                    "&::before": {
                      content: '""',
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      height: 5,
                      background: (t: import("@mui/material").Theme) =>
                        `linear-gradient(90deg, ${t.palette.primary.main}, ${t.palette.brand.goldBright})`,
                    },
                  }}
                  // Hidden from assistive tech only when it is actually hidden. Marking a
                  // visible, now-clickable card aria-hidden would leave it reachable by
                  // pointer and invisible to a screen reader.
                  aria-hidden={!visible}
                  onClick={(e) => {
                    if (isActive) return;
                    // A click on the card's own button (Book consultation) is that button's,
                    // not a request to rotate — otherwise the neighbour's primary action
                    // could never be reached, only centred.
                    if ((e.target as HTMLElement).closest("button, a")) return;
                    setActiveIndex(i);
                  }}
                >
                  {renderCardContent(c)}
                </Card>
              );
            })}
      </Box>
    </Box>
  );
}
