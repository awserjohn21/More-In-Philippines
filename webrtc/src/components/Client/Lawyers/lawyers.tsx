import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Container,
  Typography,
  Grid,
  Card,
  CardContent,
  Avatar,
  Button,
  Skeleton,
  Alert,
  Stack,
  IconButton,
  Autocomplete,
  TextField,
  Chip,
  LinearProgress,
  Divider,
} from '@mui/material';
import { keyframes } from '@mui/system';
import type { Theme } from '@mui/material/styles';
import ClearIcon from '@mui/icons-material/Clear';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import PlaceIcon from '@mui/icons-material/Place';
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
import * as geohash from 'ngeohash';
import api from '../../Utils/apiClient';
import VerifiedBadge from '../../Utils/VerifiedBadge';
import { useGeolocation } from '../../Utils/useGeolocation';
import { rankRelays } from '../../Utils/relayScoring';
import { resolveDisplayName, sanitizeBio } from '../../Utils/NostrUtilsGlobal';
import { directoryLawyerName } from '../../Utils/npubDisplay';
import PublicNav from '../../Misc/PublicNav';
import { usePracticeAreas } from '../../Utils/practiceAreas';


interface PlaceType {
  country?: string;
  region?: string;
  sub_region?: string;
  municipality?: string;
  neighborhood?: string;
  street?: string;
}

interface Lawyer {
  id: string;
  name: string;
  image: string;
  about?: string;
  npub?: string;
  address?: string;
  label?: PlaceType;
  geohash?: string;
  distance?: number;
  specialization?: string[];
  /** Whether this lawyer has an active (non-revoked) verified-lawyer badge (`account_badges`). */
  hasBadge?: boolean;
}

const lawyerCardEnter = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const CARD_SX = {
  border: "1px solid",
  borderColor: "divider",
  borderRadius: 3,
  bgcolor: "brand.card",
  boxShadow: (theme: Theme) => theme.shadows[3],
  height: "100%",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  transition: "box-shadow 180ms ease, transform 180ms ease, border-color 180ms ease",
  "&:hover": {
    boxShadow: (theme: Theme) => theme.shadows[8],
    borderColor: "primary.main",
    transform: "translateY(-2px)",
  },
} as const;

const CONTENT_SX = {
  p: { xs: 3, sm: 4 },
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  textAlign: "center",
  gap: 1.5,
  flexGrow: 1,
} as const;

/** Public lawyers directory: fetches from API, enriches with Nostr kind-0 metadata.
 *  Skeletons held until profiles resolve (oneose or 6 s) to prevent npub flash.
 *  Location filter derived from actual lawyer labels — no geocode API needed.
 *  Geolocation uses watchPosition for accuracy; raw coordinates never leave the callback scope
 *  and are never stored in state, logged with coords, or sent to the server. */
const LawyersPage: React.FC = () => {
  const { areas: practiceAreaOptions } = usePracticeAreas();
  const navigate = useNavigate();
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const { status: locationStatus, geohash: clientGeohash, accuracyMeters: locationAccuracy } = useGeolocation();
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [selectedCity, setSelectedCity] = useState<string | null>(null);
  const [selectedSpecializations, setSelectedSpecializations] = useState<string[]>([]);


  // --- Derived filter options from real lawyer data ---

  const countries = useMemo(() => {
    const all = [...new Set(
      lawyers.filter(l => l.label?.country).map(l => l.label!.country!)
    )];
    return all.sort((a, b) => {
      if (a === 'Philippines') return -1;
      if (b === 'Philippines') return 1;
      return a.localeCompare(b);
    });
  }, [lawyers]);

  const regions = useMemo(() =>
    selectedCountry
      ? [...new Set(
          lawyers
            .filter(l => l.label?.country === selectedCountry && l.label?.region)
            .map(l => l.label!.region!)
        )].sort()
      : []
  , [lawyers, selectedCountry]);

  const cities = useMemo(() =>
    selectedRegion
      ? [...new Set(
          lawyers
            .filter(l =>
              l.label?.country === selectedCountry &&
              l.label?.region === selectedRegion &&
              l.label?.municipality
            )
            .map(l => l.label!.municipality!)
        )].sort()
      : []
  , [lawyers, selectedCountry, selectedRegion]);

  // Filtered list — instant, no API call
  const displayedLawyers = useMemo(() => {
    if (!selectedCountry) return lawyers;
    return lawyers.filter(l => {
      if (!l.label) return false;
      if (selectedCity)
        return l.label.municipality === selectedCity &&
               l.label.region === selectedRegion &&
               l.label.country === selectedCountry;
      if (selectedRegion)
        return l.label.region === selectedRegion &&
               l.label.country === selectedCountry;
      return l.label.country === selectedCountry;
    });
  }, [lawyers, selectedCountry, selectedRegion, selectedCity]);

  // Top 3 closest lawyers with a known geohash — drives the Near You section
  const nearbyLawyers = useMemo(() => {
    if (!clientGeohash) return [];
    return lawyers
      .filter(l => l.geohash)
      .map(l => ({ ...l, distance: getDistanceBetweenGeohashes(clientGeohash, l.geohash!) }))
      .filter(l => isFinite(l.distance))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3);
  }, [lawyers, clientGeohash]);

  const hasLocationFilter = Boolean(selectedCountry);
  const hasSpecializationFilter = selectedSpecializations.length > 0;
  const hasFilter = hasLocationFilter || hasSpecializationFilter;
  const locationSummary = selectedCity
    ? [selectedCity, selectedRegion, selectedCountry].filter(Boolean).join(', ')
    : selectedRegion
    ? [selectedRegion, selectedCountry].filter(Boolean).join(', ')
    : selectedCountry ?? '';
  const filterSummary = [locationSummary, selectedSpecializations.join(', ')]
    .filter(Boolean)
    .join(' · ');


  // --- Effects ---

  // Re-sort lawyers by distance whenever geolocation resolves
  useEffect(() => {
    if (!clientGeohash || lawyers.length === 0) return;
    const sorted = [...lawyers]
      .map(l => ({
        ...l,
        distance: l.geohash
          ? getDistanceBetweenGeohashes(clientGeohash, l.geohash)
          : Infinity,
      }))
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
    setLawyers(sorted);
  }, [clientGeohash]);

  // Main data fetch: API → Nostr profiles (held until oneose or 6 s timeout)
  useEffect(() => {
    let cancelled = false;

    const fetchNostrProfiles = async (apiData: { npub: string; id: number }[]): Promise<void> => {
      const pool = new SimplePool();
      const relays = [
        "wss://relay.damus.io",
        "wss://eden.nostr.land",
        "wss://nos.lol",
        "wss://nostr.wine",
        "wss://nostr.bitcoiner.social",
        "wss://feeds.nostr.band",
        "wss://relay.snort.social",
        "wss://nostr.oxtr.dev",
        "wss://relay.primal.net",
        "wss://purplerelay.com",
      ];

      const authors = apiData
        .map(l => {
          try {
            const { type, data: pk } = nip19.decode(l.npub);
            return type === 'npub' ? (pk as string) : null;
          } catch { return null; }
        })
        .filter((pk): pk is string => pk !== null);

      if (authors.length === 0) return;

      // Rank to the fastest reachable relays; a dead relay (e.g.
      // feeds.nostr.band) scores Infinity and is dropped.
      const rankedRelays = await rankRelays(pool, relays);
      // A newer selectedSpecializations change superseded this fetch while ranking was in
      // flight -- don't open a subscription this effect no longer cares about (P13).
      if (cancelled) { pool.close(rankedRelays); return; }

      return new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };

        try {
          const sub = pool.subscribeMany(rankedRelays, { kinds: [0], authors }, {
            onevent: (ev) => {
              // A stale profile-enrichment event must not patch a roster a newer fetch has
              // already replaced (same root cause as fetchLawyers' own guard below).
              if (cancelled) return;
              try {
                const meta = JSON.parse(ev.content);
                const match = apiData.find(l => {
                  try { return (nip19.decode(l.npub).data as string) === ev.pubkey; }
                  catch { return false; }
                });
                if (!match) return;
                setLawyers(prev =>
                  prev.map(l => {
                    if (l.id !== match.id.toString()) return l;
                    return {
                      ...l,
                      name: resolveDisplayName(meta) || meta.username || l.name,
                      image: meta.picture || meta.profileUrl || l.image,
                      about: sanitizeBio(meta.about || meta.bio || l.about),
                      address: meta.address || undefined,
                      geohash: meta.geohash || undefined,
                      label: meta.label || undefined,
                    };
                  })
                );
              } catch { /* malformed metadata — skip */ }
            },
            oneose: () => { sub.close(); finish(); },
          });
          setTimeout(() => { sub.close(); pool.close(rankedRelays); finish(); }, 6000);
        } catch { pool.close(rankedRelays); finish(); }
      });
    };

    const fetchLawyers = async () => {
      setIsLoading(true);
      setFetchError(null);
      try {
        const params = selectedSpecializations.length
          ? { specialization: selectedSpecializations.join(',') }
          : {};
        const response = await api.get('/db_api/lawyers', { params });
        // A newer selectedSpecializations change superseded this fetch while it was in
        // flight -- its response is stale and must never overwrite whatever the current
        // fetch has since committed (P13: this was previously unconditional, so whichever
        // request's response resolved last won, even a since-superseded one).
        if (cancelled) return;
        if (response.status === 200) {
          const data: { npub: string; id: number; specialization?: string[]; has_badge?: boolean; nostr_display_name?: string | null; verified_name?: string | null }[] = response.data ?? [];
          setLawyers(data.map(l => ({
            id: l.id.toString(),
            name: directoryLawyerName(l),
            image: '',
            about: '',
            npub: l.npub,
            specialization: l.specialization,
            hasBadge: l.has_badge,
          })));
          await fetchNostrProfiles(data);
        } else if (!cancelled) {
          setFetchError('Could not load lawyers. Please try again.');
        }
      } catch {
        if (!cancelled) setFetchError('Could not connect to the server. Please check your connection and try again.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchLawyers();
    return () => { cancelled = true; };
  }, [selectedSpecializations]);


  // --- Helpers ---

  function getDistanceBetweenGeohashes(h1: string, h2: string): number {
    try {
      const c1 = geohash.decode(h1);
      const c2 = geohash.decode(h2);
      const R = 6371;
      const dLat = (c2.latitude - c1.latitude) * Math.PI / 180;
      const dLon = (c2.longitude - c1.longitude) * Math.PI / 180;
      const lat1 = c1.latitude * Math.PI / 180;
      const lat2 = c2.latitude * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    } catch { return Infinity; }
  }

  const handleSelectLawyer = (lawyer: Lawyer) =>
    navigate(`${window.location.pathname}/${lawyer.id}/bookings`, { state: { lawyer } });

  const clearFilters = () => {
    setSelectedCountry(null);
    setSelectedRegion(null);
    setSelectedCity(null);
    // Returns the SAME array reference when already empty (e.g. only a location filter was
    // set) so React bails out of the update instead of re-triggering the fetch effect on an
    // already-empty specialization filter (P13).
    setSelectedSpecializations(prev => prev.length ? [] : prev);
  };


  // --- Sub-components ---

  const SkeletonCard = () => (
    <Card elevation={0} sx={CARD_SX}>
      <CardContent sx={{ ...CONTENT_SX, gap: 1.5 }}>
        <Skeleton variant="circular" width={88} height={88} sx={{ flexShrink: 0 }} />
        <Skeleton variant="text" width="55%" height={30} />
        <Skeleton variant="text" width="90%" />
        <Skeleton variant="text" width="75%" />
        <Skeleton variant="text" width="60%" />
        <Skeleton variant="rounded" width="100%" height={44} sx={{ mt: 1 }} />
      </CardContent>
    </Card>
  );

  const LawyerCard = ({ lawyer, index = 0 }: { lawyer: Lawyer; index?: number }) => (
    <Card
      elevation={0}
      sx={{
        ...CARD_SX,
        animation: `${lawyerCardEnter} 260ms ease-out both`,
        animationDelay: `${index * 60}ms`,
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
          animationDelay: "0ms",
        },
      }}
    >
      <CardContent sx={CONTENT_SX}>
        {/* /db_api/lawyers returns only lawyers with approval_status = 'approved'. */}
        <VerifiedBadge verified avatarSize={88}>
          <Avatar
            src={lawyer.image || undefined}
            alt={lawyer.name}
            sx={{
              width: 88,
              height: 88,
              flexShrink: 0,
              border: "2px solid",
              borderColor: "primary.main",
              fontSize: "1.75rem",
            }}
          >
            {lawyer.name.charAt(0).toUpperCase()}
          </Avatar>
        </VerifiedBadge>

        <Typography
          variant="h6"
          sx={{
            fontWeight: 700, lineHeight: 1.3, wordBreak: "break-word", width: "100%",
            display: "flex", alignItems: "center", gap: 0.5,
          }}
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

        {lawyer.distance !== undefined && isFinite(lawyer.distance) && lawyer.distance < 50 && (
          <Chip
            label={`${lawyer.distance.toFixed(1)} km away`}
            size="small"
            color="success"
            variant="outlined"
          />
        )}

        {lawyer.specialization && lawyer.specialization.length > 0 && (
          <Typography variant="caption" color="text.secondary">
            {lawyer.specialization.join(", ")}
          </Typography>
        )}

        {lawyer.about && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{
              display: "-webkit-box",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: 3,
              overflow: "hidden",
              lineHeight: 1.65,
              width: "100%",
            }}
          >
            {lawyer.about}
          </Typography>
        )}

        {lawyer.address && (
          <Stack direction="row" spacing={0.5} sx={{ width: "100%", alignItems: "flex-start" }}>
            <PlaceIcon sx={{ fontSize: "0.875rem", color: "text.secondary", mt: "1px", flexShrink: 0 }} />
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
              {lawyer.address}
            </Typography>
          </Stack>
        )}

        <Box sx={{ mt: "auto", pt: 2, width: "100%" }}>
          <Button
            variant="contained"
            size="large"
            fullWidth
            onClick={() => handleSelectLawyer(lawyer)}
            sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 }}
          >
            Book Appointment
          </Button>
        </Box>
      </CardContent>
    </Card>
  );


  // --- Render ---

  return (
    <>
      {/* Same nav as the landing page (App.tsx) — this route sits outside
          ClientLayout (Routes.tsx) and is reached directly from that nav's
          "Browse Attorneys" link, on the same fixed light theme (main.tsx),
          so it carries the exact same bar rather than separate chrome. */}
      <PublicNav />

      {/* Same ground as the landing page (App.tsx's outermost `brand.desk`).
          This page is reached straight from that page's nav and carries its
          nav bar, so the two now share a ground rather than this one sitting
          on its own tinted wash — the earlier blue-tinted band read as a
          different surface the moment you crossed the link. */}
      <Box
        sx={{
          // Literal fallback for the bare MUI theme this page's test suite
          // renders under, which has no custom palette group.
          bgcolor: (t) => t.palette.brand?.desk ?? '#E2D2BF',
          minHeight: "100vh",
          py: { xs: 5, md: 7 },
        }}
      >
        <Container maxWidth="lg">

          {/* Page header */}
          <Box sx={{ mb: 4 }}>
            <Typography variant="overline" color="primary.main" sx={{ display: "block", mb: 0.75 }}>
              Legal Directory
            </Typography>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2.25rem", color: "text.primary", mb: 1 }}>
              Available Lawyers
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 500, lineHeight: 1.7 }}>
              Verified legal professionals ready to assist with affidavits, filings, and consultations.
            </Typography>
          </Box>

          {/* Location status banners */}
          {locationStatus === "requesting" && (
            <Alert
              severity="info"
              icon={<MyLocationIcon fontSize="small" />}
              sx={{ mb: 3, borderRadius: 2 }}
            >
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                Detecting your location to find nearby lawyers…
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                Only a location area hash is used — your exact coordinates are never stored or transmitted.
              </Typography>
              <LinearProgress sx={{ borderRadius: 1 }} />
            </Alert>
          )}

          {locationStatus === "denied" && (
            <Alert severity="warning" sx={{ mb: 3, borderRadius: 2 }}>
              Location access denied. Enable it in your browser settings to see lawyers near you.
            </Alert>
          )}

          {/* Near You section — visible only when geolocation granted and at least 1 lawyer has geohash */}
          {locationStatus === "granted" && nearbyLawyers.length > 0 && !isLoading && (
            <Box sx={{ mb: 5 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
                <MyLocationIcon sx={{ fontSize: 16, color: "primary.main" }} />
                <Typography variant="overline" color="primary.main">
                  Near You
                </Typography>
                {locationAccuracy !== null && (
                  <Chip
                    label={`±${locationAccuracy}m accuracy`}
                    size="small"
                    variant="outlined"
                    sx={{ height: 18, fontSize: "0.65rem" }}
                  />
                )}
              </Stack>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.5rem", color: "text.primary", mb: 1 }}>
                We've found lawyers around your area
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                Showing the {nearbyLawyers.length} closest verified lawyer{nearbyLawyers.length !== 1 ? 's' : ''} to your current location.
              </Typography>
              <Grid container spacing={3}>
                {nearbyLawyers.map((lawyer, i) => (
                  <Grid key={`nearby-${lawyer.id}`} size={{ xs: 12, sm: 6, lg: 4 }}>
                    <LawyerCard lawyer={lawyer} index={i} />
                  </Grid>
                ))}
              </Grid>
              <Divider sx={{ mt: 5 }} />
            </Box>
          )}

          {/* Location filter */}
          <Box
            sx={{
              bgcolor: "brand.surface2",
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 3,
              p: { xs: 3, sm: 4 },
              mb: 4,
            }}
          >
            <Typography variant="overline" color="text.secondary" sx={{ display: "block", mb: 2 }}>
              Filter by Location
            </Typography>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
              <Autocomplete
                options={countries}
                value={selectedCountry}
                onChange={(_, value) => {
                  setSelectedCountry(value);
                  setSelectedRegion(null);
                  setSelectedCity(null);
                }}
                disabled={isLoading || countries.length === 0}
                sx={{ flex: 1 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Country"
                    placeholder="Select country"
                    size="small"
                  />
                )}
              />

              <Autocomplete
                options={regions}
                value={selectedRegion}
                onChange={(_, value) => {
                  setSelectedRegion(value);
                  setSelectedCity(null);
                }}
                disabled={isLoading || !selectedCountry || regions.length === 0}
                sx={{ flex: 1 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Region"
                    placeholder={selectedCountry ? "Select region" : "Select country first"}
                    size="small"
                  />
                )}
              />

              <Autocomplete
                options={cities}
                value={selectedCity}
                onChange={(_, value) => setSelectedCity(value)}
                disabled={isLoading || !selectedRegion || cities.length === 0}
                sx={{ flex: 1 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="City / Municipality"
                    placeholder={selectedRegion ? "Select city" : "Select region first"}
                    size="small"
                  />
                )}
              />

              {hasFilter && (
                <IconButton
                  onClick={clearFilters}
                  size="small"
                  title="Clear filters"
                  sx={{
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 1.5,
                    flexShrink: 0,
                    alignSelf: { xs: 'flex-start', sm: 'center' },
                  }}
                >
                  <ClearIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>

            {hasFilter && !isLoading && (
              <Stack direction="row" spacing={1} sx={{ mt: 2, alignItems: "center" }}>
                <Chip
                  label={`${displayedLawyers.length} lawyer${displayedLawyers.length !== 1 ? 's' : ''} in ${filterSummary}`}
                  size="small"
                  color="primary"
                  variant="outlined"
                  onDelete={clearFilters}
                />
              </Stack>
            )}
          </Box>

          {/* Specialty filter */}
          <Box
            sx={{
              bgcolor: "brand.surface2",
              border: "1px solid",
              borderColor: "divider",
              borderRadius: 3,
              p: { xs: 3, sm: 4 },
              mb: 4,
            }}
          >
            <Typography variant="overline" color="text.secondary" sx={{ display: "block", mb: 2 }}>
              Filter by Specialty
            </Typography>

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
              <Autocomplete
                multiple
                options={practiceAreaOptions}
                value={selectedSpecializations}
                onChange={(_, value) => setSelectedSpecializations(value)}
                disabled={isLoading}
                sx={{ flex: 1 }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Practice area"
                    placeholder={selectedSpecializations.length ? undefined : "Select one or more"}
                    size="small"
                  />
                )}
              />

              {hasSpecializationFilter && (
                <IconButton
                  onClick={() => setSelectedSpecializations(prev => prev.length ? [] : prev)}
                  size="small"
                  title="Clear specialty filter"
                  sx={{
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 1.5,
                    flexShrink: 0,
                    alignSelf: { xs: 'flex-start', sm: 'center' },
                  }}
                >
                  <ClearIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          </Box>

          {/* Loading */}
          {isLoading && (
            <Grid container spacing={3}>
              {Array.from({ length: 3 }).map((_, i) => (
                <Grid key={i} size={{ xs: 12, sm: 6, lg: 4 }}>
                  <SkeletonCard />
                </Grid>
              ))}
            </Grid>
          )}

          {/* Error */}
          {!isLoading && fetchError && (
            <Alert severity="error" sx={{ mb: 3, borderRadius: 2 }}>
              {fetchError}
            </Alert>
          )}

          {/* Empty */}
          {!isLoading && !fetchError && displayedLawyers.length === 0 && (
            <Box sx={{ textAlign: "center", py: 10 }}>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.5rem", color: "text.primary", mb: 1 }}>
                {hasFilter ? `No lawyers match: ${filterSummary}` : "No lawyers available"}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: hasFilter ? 2 : 0 }}>
                {hasFilter
                  ? "Try broadening your search — a wider region or fewer specialties."
                  : "Please check back later for available appointments."}
              </Typography>
              {hasFilter && (
                <Button
                  variant="outlined"
                  color="inherit"
                  size="small"
                  onClick={clearFilters}
                  sx={{ mt: 1, borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontSize: "0.78rem" }}
                >
                  Clear filters
                </Button>
              )}
            </Box>
          )}

          {/* Full directory */}
          {!isLoading && !fetchError && displayedLawyers.length > 0 && (
            <>
              {hasFilter && (
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.35rem", color: "text.primary", mb: 2.5 }}>
                  All Lawyers
                </Typography>
              )}
              <Grid container spacing={3}>
                {displayedLawyers.map((lawyer, i) => (
                  <Grid key={lawyer.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                    <LawyerCard lawyer={lawyer} index={i} />
                  </Grid>
                ))}
              </Grid>
            </>
          )}

        </Container>
      </Box>
    </>
  );
};

export default LawyersPage;
