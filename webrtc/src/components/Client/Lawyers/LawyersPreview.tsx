import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Grid,
  Card,
  CardContent,
  Typography,
  Avatar,
  Button,
  Skeleton,
} from "@mui/material";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
import api from "../../Utils/apiClient";
import { rankRelays } from "../../Utils/relayScoring";
import { sanitizeBio, resolveDisplayName } from "../../Utils/NostrUtilsGlobal";
import { directoryLawyerName } from "../../Utils/npubDisplay";
import VerifiedBadge from "../../Utils/VerifiedBadge";

interface Lawyer {
  id: string;
  name: string;
  image: string;
  about: string;
  location: string;
  npub: string;
  isPlaceholder?: boolean;
  specialization?: string[];
  /** Whether this lawyer has an active (non-revoked) verified-lawyer badge (`account_badges`). */
  hasBadge?: boolean;
}

type Phase = "loading" | "fallback" | "loaded";

/** Shared with CounselCarousel.tsx, which imports this rather than keeping its own copy. */
export const NOSTR_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://nostr.wine",
  "wss://feeds.nostr.band",
  "wss://relay.snort.social",
];

const PLACEHOLDERS: Lawyer[] = Array.from({ length: 3 }, (_, i) => ({
  id: `ph-${i + 1}`,
  name: "Verified Attorney",
  about: "Accepting new clients through MoreInLaw. Book a consultation to get started.",
  image: "",
  location: "",
  npub: "",
  isPlaceholder: true,
}));

const CARD_SX = {
  border: "1px solid",
  borderColor: "divider",
  borderRadius: 3,
  boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
  height: "100%",
  display: "flex",
  flexDirection: "column",
  transition: "box-shadow 180ms ease, transform 180ms ease",
  "&:hover": {
    boxShadow: "0 12px 24px rgba(15,23,42,0.10)",
    transform: "translateY(-2px)",
  },
} as const;

const CONTENT_SX = {
  p: { xs: 3, sm: 4 },
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  textAlign: "center",
  gap: 1,
  flexGrow: 1,
} as const;

/** Landing-page lawyer preview: fetches up to 6 lawyers and enriches with Nostr kind-0 metadata.
 *  Falls back to generic attorney placeholder cards when the backend is unreachable. */
export default function LawyersPreview() {
  const navigate = useNavigate();
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [phase, setPhase] = useState<Phase>("loading");

  useEffect(() => {
    let cancelled = false;

    const fetchLawyers = async () => {
      try {
        const resp = await api.get("/db_api/lawyers");
        if (cancelled) return;

        const raw: { id: number; npub: string; specialization?: string[]; has_badge?: boolean; nostr_display_name?: string | null; verified_name?: string | null }[] = resp.data ?? [];
        if (raw.length === 0) {
          setLawyers(PLACEHOLDERS);
          setPhase("fallback");
          return;
        }

        const initial: Lawyer[] = raw.slice(0, 6).map((l) => ({
          id: String(l.id),
          npub: l.npub,
          name: directoryLawyerName(l),
          image: "",
          about: "",
          location: "",
          specialization: l.specialization,
          hasBadge: l.has_badge,
        }));

        setLawyers(initial);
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

        const relays = await rankRelays(pool, NOSTR_RELAYS);
        const sub = pool.subscribeMany(
          relays,
          { kinds: [0], authors },
          {
            onevent: (event) => {
              if (cancelled) return;
              try {
                const meta = JSON.parse(event.content);
                setLawyers((prev) =>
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
                      about: sanitizeBio(meta.about || meta.bio || l.about),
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
          setLawyers(PLACEHOLDERS);
          setPhase("fallback");
        }
      }
    };

    fetchLawyers();
    return () => { cancelled = true; };
  }, []);

  if (phase === "loading") {
    return (
      <Grid container spacing={3}>
        {Array.from({ length: 3 }).map((_, i) => (
          <Grid key={i} size={{ xs: 12, sm: 6, lg: 4 }}>
            <Card elevation={0} sx={CARD_SX}>
              <CardContent sx={{ ...CONTENT_SX, gap: 1.5 }}>
                <Skeleton variant="circular" width={88} height={88} />
                <Skeleton variant="text" width="60%" height={28} />
                <Skeleton variant="text" width="80%" />
                <Skeleton variant="text" width="50%" />
                <Skeleton variant="rounded" width="100%" height={42} sx={{ mt: 1 }} />
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>
    );
  }

  return (
    <Grid container spacing={3}>
      {lawyers.map((lawyer) => (
        <Grid key={lawyer.id} size={{ xs: 12, sm: 6, lg: 4 }}>
          <Card elevation={0} sx={CARD_SX}>
            <CardContent sx={CONTENT_SX}>
              {/* Placeholders are shown when the backend is unreachable; every real entry
                  comes from /db_api/lawyers, which returns approved lawyers only. */}
              <VerifiedBadge verified={!lawyer.isPlaceholder} avatarSize={88} sx={{ mb: 1 }}>
                <Avatar
                  src={lawyer.image || undefined}
                  alt={lawyer.name}
                  sx={{
                    width: 88,
                    height: 88,
                    border: "2px solid",
                    borderColor: "primary.main",
                    bgcolor: lawyer.isPlaceholder ? "primary.main" : undefined,
                    color: "common.white",
                    fontSize: "2rem",
                  }}
                >
                  {lawyer.isPlaceholder
                    ? <AccountCircleIcon sx={{ fontSize: 56 }} />
                    : lawyer.name.charAt(0).toUpperCase()}
                </Avatar>
              </VerifiedBadge>

              <Typography
                variant="h6"
                sx={{ fontWeight: 700, lineHeight: 1.25, display: "flex", alignItems: "center", gap: 0.5 }}
              >
                {lawyer.name}
                {lawyer.hasBadge && (
                  <Box
                    component="img"
                    src="/badges/badge.svg"
                    alt="Certified MoreInLawyer"
                    sx={{ width: 20, height: 20, flexShrink: 0 }}
                  />
                )}
              </Typography>

              {lawyer.about && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    display: "-webkit-box",
                    WebkitBoxOrient: "vertical",
                    WebkitLineClamp: 2,
                    overflow: "hidden",
                    lineHeight: 1.6,
                  }}
                >
                  {lawyer.about}
                </Typography>
              )}

              {lawyer.location && (
                <Typography variant="caption" color="text.secondary">
                  📍 {lawyer.location}
                </Typography>
              )}

              {lawyer.specialization && lawyer.specialization.length > 0 && (
                <Typography variant="caption" color="text.secondary">
                  {lawyer.specialization.join(", ")}
                </Typography>
              )}

              <Box sx={{ mt: "auto", pt: 2, width: "100%" }}>
                <Button
                  variant="contained"
                  size="large"
                  fullWidth
                  onClick={() => navigate("/lawyers")}
                >
                  Book Appointment
                </Button>
              </Box>
            </CardContent>
          </Card>
        </Grid>
      ))}
    </Grid>
  );
}
