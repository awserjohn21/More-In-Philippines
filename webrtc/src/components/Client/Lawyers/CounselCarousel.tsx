import { useState, useEffect, useRef } from "react";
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
} from "@mui/material";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { SimplePool, nip19 } from "nostr-tools";
import api from "../../Utils/apiClient";

interface Counsel {
  id: string;
  npub: string;
  name: string;
  image: string;
  location: string;
  isPlaceholder?: boolean;
}

type Phase = "loading" | "fallback" | "loaded";

const NOSTR_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://nostr.wine",
  "wss://feeds.nostr.band",
  "wss://relay.snort.social",
];

const PLACEHOLDERS: Counsel[] = Array.from({ length: 4 }, (_, i) => ({
  id: `ph-${i + 1}`,
  npub: "",
  name: "Verified Counsel",
  location: "",
  image: "",
  isPlaceholder: true,
}));

const CARD_W = 340;

/**
 * Landing "counsel storefront": a horizontal, theme-aware MUI scroller of real
 * approved lawyers (fetched from `/db_api/lawyers`, enriched with Nostr kind-0
 * metadata — same source as `LawyersPreview`). Card layout matches the design
 * mockup (photo-left header, gradient top-bar, uppercase CTA) but shows only
 * backed data: photo, name, city. Fabricated mockup fields (availability pill,
 * practice tags, distance, category chips) are intentionally omitted until the
 * backend supplies them. "Book consultation" routes to `/book/:lawyerId`
 * (`ProtectedRoute` gates unauthenticated visitors to `/login`; an already
 * logged-in client goes straight through instead of bouncing off `/login`'s
 * own guest-only redirect).
 *
 * Reusable: the upcoming authenticated client homepage reuses this scroller.
 */
export default function CounselCarousel() {
  const navigate = useNavigate();
  const [counsel, setCounsel] = useState<Counsel[]>([]);
  const [phase, setPhase] = useState<Phase>("loading");
  const [canScroll, setCanScroll] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    const fetchCounsel = async () => {
      try {
        const resp = await api.get("/db_api/lawyers");
        if (cancelled) return;

        const raw: { id: number; npub: string }[] = resp.data ?? [];
        if (raw.length === 0) {
          setCounsel(PLACEHOLDERS);
          setPhase("fallback");
          return;
        }

        const initial: Counsel[] = raw.map((l) => ({
          id: String(l.id),
          npub: l.npub,
          name: l.npub.length > 12 ? `${l.npub.slice(0, 8)}…${l.npub.slice(-4)}` : l.npub,
          image: "",
          location: "",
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

        const sub = pool.subscribeMany(
          NOSTR_RELAYS,
          { kinds: [0], authors },
          {
            onevent: (event) => {
              if (cancelled) return;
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
                      name: meta.displayName || meta.name || meta.username || l.name,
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
          pool.close(NOSTR_RELAYS);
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

  // Show arrows / auto-advance only when the row actually overflows (more than
  // one card visible-worth). Re-checks on data change and container resize, so
  // a single card (e.g. mobile) correctly hides the arrows.
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = () => setCanScroll(el.scrollWidth > el.clientWidth + 4);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [counsel]);

  // Auto-advance one card at a time; loop back at the end. Pauses on hover and
  // respects prefers-reduced-motion. Only runs when the row is scrollable.
  useEffect(() => {
    if (!canScroll) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const id = setInterval(() => {
      const el = trackRef.current;
      if (!el || pausedRef.current) return;
      if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 4) {
        el.scrollTo({ left: 0, behavior: "smooth" });
      } else {
        el.scrollBy({ left: CARD_W + 20, behavior: "smooth" });
      }
    }, 4000);
    return () => clearInterval(id);
  }, [canScroll]);

  const scrollByCards = (dir: 1 | -1) => {
    trackRef.current?.scrollBy({ left: dir * CARD_W * 2, behavior: "smooth" });
  };

  const arrowSx = {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    zIndex: 2,
    bgcolor: "background.paper",
    border: "1px solid",
    borderColor: "divider",
    color: "text.primary",
    boxShadow: 2,
    "&:hover": { bgcolor: "background.paper", borderColor: "primary.main" },
  } as const;

  const trackSx = {
    display: "flex",
    gap: 2.5,
    overflowX: "auto",
    scrollSnapType: "x mandatory",
    pb: 1,
    scrollbarWidth: "none",
    "&::-webkit-scrollbar": { display: "none" },
  } as const;

  const cardSx = {
    scrollSnapAlign: "start",
    flex: "0 0 auto",
    width: CARD_W,
    maxWidth: "88vw",
    minHeight: 300,
    bgcolor: "brand.card",
    borderRadius: 4,
    border: "1px solid",
    borderColor: "divider",
    overflow: "hidden",
    position: "relative",
    display: "flex",
    flexDirection: "column",
    transition: "transform 180ms ease, border-color 180ms ease, box-shadow 180ms ease",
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
    "&:hover": {
      transform: "translateY(-3px)",
      borderColor: "primary.main",
      boxShadow: 3,
    },
  } as const;

  return (
    <Box
      sx={{ position: "relative" }}
      onMouseEnter={() => { pausedRef.current = true; }}
      onMouseLeave={() => { pausedRef.current = false; }}
    >
      {/* Side arrows — vertically centered on the card row, overlapping edges.
          Hidden when the row doesn't overflow (e.g. a single card on mobile). */}
      <IconButton
        aria-label="Scroll counsel left"
        sx={{ ...arrowSx, left: { xs: -6, md: -22 }, display: canScroll ? { xs: "none", sm: "flex" } : "none" }}
        onClick={() => scrollByCards(-1)}
      >
        <ChevronLeftIcon />
      </IconButton>
      <IconButton
        aria-label="Scroll counsel right"
        sx={{ ...arrowSx, right: { xs: -6, md: -22 }, display: canScroll ? { xs: "none", sm: "flex" } : "none" }}
        onClick={() => scrollByCards(1)}
      >
        <ChevronRightIcon />
      </IconButton>

      <Box ref={trackRef} sx={trackSx}>
        {phase === "loading"
          ? Array.from({ length: 4 }).map((_, i) => (
              <Card key={i} elevation={0} sx={cardSx}>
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
            ))
          : counsel.map((c) => (
              <Card key={c.id} elevation={0} sx={cardSx}>
                <CardContent sx={{ p: 3, pt: 3.5, display: "flex", flexDirection: "column", flexGrow: 1 }}>
                  {/* Photo-left header */}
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
                      sx={{ fontWeight: 600, lineHeight: 1.2, wordBreak: "break-word" }}
                    >
                      {c.name}
                    </Typography>
                  </Box>

                  {/* Location (city only) */}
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
                      onClick={() =>
                        navigate(`/book/${c.id}`, {
                          state: { lawyer: { id: c.id, name: c.name, npub: c.npub, address: c.location, image: c.image } },
                        })
                      }
                      sx={{ textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em", borderRadius: 999 }}
                    >
                      Book consultation
                    </Button>
                  </Box>
                </CardContent>
              </Card>
            ))}
      </Box>
    </Box>
  );
}
