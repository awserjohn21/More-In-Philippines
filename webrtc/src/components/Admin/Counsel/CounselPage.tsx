import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Avatar, Box, Chip, Container, Typography, CardContent, Button, TextField, InputAdornment, Skeleton } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import CheckIcon from "@mui/icons-material/Check";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { showAlert } from "../../Utils/AlertContext";
import { AccentCard } from "../../Utils/LawyerPrimitives";
import { PRACTICE_AREAS } from "../../../constants/practiceAreas";

interface Colleague {
  id: number;
  npub: string;
  name: string;
  image?: string;
  location?: string;
  /** From `GET /db_api/lawyers`, which aggregates `lawyer_practice_areas` server-side.
   *  Sourced from Postgres rather than the Nostr kind-0 `specialization` field, so it is
   *  present even for a colleague whose relay metadata has not resolved. */
  practiceAreas: string[];
}

/**
 * Counsel network directory. "Request consult" reuses the exact same real
 * booking flow clients use (/book/:lawyerId) — a lawyer booking a colleague
 * produces a real lawyer_time_slots row, which lands in that colleague's
 * real Home-tab Requests rail, same accept/decline path. No separate
 * request/acceptance system was built, per the user's explicit direction.
 *
 * "Refer a matter" has no backing concept in the schema at all (no matter/
 * case-file entity exists yet — see the Clients tab's same gap), so it
 * stays a local, unpersisted "sent" confirmation, matching the prototype.
 */
export default function CounselPage() {
  const navigate = useNavigate();
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /** `null` = no practice-area filter. */
  const [area, setArea] = useState<string | null>(null);
  const [sentState, setSentState] = useState<Record<number, "consult" | "refer">>({});

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: userRes } = await api.get("/db_api/user");
        const ownNpub: string | undefined = userRes?.user?.npub;

        const { data: raw } = await api.get<{ npub: string; id: number; specialization?: string[] }[]>(
          "/db_api/lawyers",
        );
        const others = (raw ?? []).filter((l) => l.npub !== ownNpub);

        const resolved = await Promise.all(
          others.map(async (l) => {
            const meta = await fetchMetadata(convertToHex(l.npub) as string).catch(() => null) as
              { display_name?: string; name?: string; picture?: string; address?: string } | null;
            return {
              id: l.id,
              npub: l.npub,
              name: meta?.display_name || meta?.name || l.npub,
              image: meta?.picture || undefined,
              location: meta?.address || undefined,
              practiceAreas: l.specialization ?? [],
            };
          })
        );
        if (mounted) setColleagues(resolved);
      } catch (err) {
        console.warn("Could not fetch counsel directory", err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  /** Only offer areas somebody in the directory actually practises — a filter that
   *  always returns nothing is worse than no filter. */
  const availableAreas = useMemo(() => {
    const present = new Set(colleagues.flatMap((c) => c.practiceAreas));
    return PRACTICE_AREAS.filter((a) => present.has(a));
  }, [colleagues]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return colleagues.filter((c) => {
      if (area && !c.practiceAreas.includes(area)) return false;
      return !q || c.name.toLowerCase().includes(q);
    });
  }, [colleagues, search, area]);

  // Drop a filter that no longer matches anyone once the roster resolves, so the page
  // cannot get stuck showing an empty list under a selection the user cannot see.
  useEffect(() => {
    if (area && !availableAreas.includes(area as typeof PRACTICE_AREAS[number])) setArea(null);
  }, [area, availableAreas]);

  const refer = (c: Colleague) => {
    setSentState((prev) => ({ ...prev, [c.id]: "refer" }));
    showAlert(`Matter referred to ${c.name} — awaiting their response`, "success");
  };

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1320, py: { xs: 3, md: 4 } }}>
          <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
            <Box>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", fontWeight: 500 }}>
                Counsel network
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, maxWidth: 560 }}>
                Hand off matters to specialists in other practice areas. Referral fees are split per your
                engagement letter — the platform does not take a cut on attorney-to-attorney referrals.
              </Typography>
            </Box>
            {!loading && (
              <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: "nowrap" }}>
                {filtered.length} of {colleagues.length} colleagues
              </Typography>
            )}
          </Box>

          <TextField
            fullWidth
            size="small"
            placeholder="Search name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ mt: 3, mb: 2, maxWidth: 420 }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          />

          {/* Practice-area filter. Same pill treatment as the client roster's FilterBar,
              but functional: that one disables every option behind a "coming soon"
              tooltip, because it predates practice areas existing. They exist now —
              GET /db_api/lawyers aggregates lawyer_practice_areas server-side — so this
              filters for real rather than copying a placeholder.

              Wraps rather than scrolling: unlike the client carousel's filter strip this
              sits above a plain grid, and a wrapped row cannot push the page sideways. */}
          {availableAreas.length > 0 && (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: 2.5 }}>
              <Chip
                label="All areas"
                size="small"
                color={area === null ? "primary" : "default"}
                variant={area === null ? "filled" : "outlined"}
                onClick={() => setArea(null)}
              />
              {availableAreas.map((a) => (
                <Chip
                  key={a}
                  label={a}
                  size="small"
                  color={area === a ? "primary" : "default"}
                  variant={area === a ? "filled" : "outlined"}
                  onClick={() => setArea(area === a ? null : a)}
                />
              ))}
            </Box>
          )}

          {loading ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px,1fr))", gap: 3.5 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={312} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : filtered.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              {area && search.trim()
                ? `No colleagues in ${area} match that search.`
                : area
                  ? `No colleagues practise ${area}.`
                  : "No colleagues match that search."}
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px,1fr))", gap: 3.5 }}>
              {filtered.map((c) => (
                <AccentCard key={c.id} hoverLift sx={{ minHeight: 330 }}>
                  <CardContent sx={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, p: 2.75 }}>
                    <Box
                      sx={{
                        width: 64,
                        height: 64,
                        borderRadius: 2,
                        overflow: "hidden",
                        border: "1px solid",
                        borderColor: "divider",
                      }}
                    >
                      <Avatar
                        src={c.image || undefined}
                        variant="square"
                        sx={{ width: "100%", height: "100%", bgcolor: "primary.main", color: "primary.contrastText", fontSize: "1.5rem" }}
                      >
                        {c.name.charAt(0).toUpperCase()}
                      </Avatar>
                    </Box>
                    <Typography noWrap sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.22rem", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {c.name}
                    </Typography>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minHeight: 20, minWidth: 0 }}>
                      <PlaceOutlinedIcon sx={{ fontSize: 16, color: "text.secondary", flexShrink: 0 }} />
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                      >
                        {c.location || "Location not listed"}
                      </Typography>
                    </Box>

                    {/* Shows what the filter is filtering on. Capped at three so a
                        colleague who selected every area cannot stretch the card. */}
                    {c.practiceAreas.length > 0 && (
                      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                        {c.practiceAreas.slice(0, 3).map((a) => (
                          <Chip
                            key={a}
                            label={a}
                            size="small"
                            variant="outlined"
                            onClick={() => setArea(a)}
                            sx={{ height: 22, fontSize: "0.7rem" }}
                          />
                        ))}
                        {c.practiceAreas.length > 3 && (
                          <Chip
                            label={`+${c.practiceAreas.length - 3}`}
                            size="small"
                            variant="outlined"
                            sx={{ height: 22, fontSize: "0.7rem" }}
                          />
                        )}
                      </Box>
                    )}

                    <Box sx={{ display: "flex", gap: 1, mt: "auto", flexWrap: "wrap" }}>
                      {sentState[c.id] === "consult" ? (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, color: "success.main", flex: 1 }}>
                          <CheckIcon fontSize="small" />
                          <Typography variant="caption" sx={{ fontWeight: 600 }}>Payment scheduled</Typography>
                        </Box>
                      ) : sentState[c.id] === "refer" ? (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, color: "success.main", flex: 1 }}>
                          <CheckIcon fontSize="small" />
                          <Typography variant="caption" sx={{ fontWeight: 600 }}>Referral sent</Typography>
                        </Box>
                      ) : (
                        <>
                          <Button
                            size="small"
                            variant="contained"
                            color="warning"
                            sx={{ flex: 1 }}
                            onClick={() => {
                              setSentState((prev) => ({ ...prev, [c.id]: "consult" }));
                              navigate(`/book/${c.id}`, { state: { lawyer: { id: c.id.toString(), npub: c.npub, name: c.name } } });
                            }}
                          >
                            Request consult
                          </Button>
                          <Button size="small" variant="text" onClick={() => refer(c)}>
                            Refer a matter
                          </Button>
                        </>
                      )}
                    </Box>
                  </CardContent>
                </AccentCard>
              ))}
            </Box>
          )}
        </Container>
      </Box>
    </Box>
  );
}
