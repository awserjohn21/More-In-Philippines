import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Avatar, Box, Container, Typography, CardContent, Button, TextField, InputAdornment, Skeleton } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import CheckIcon from "@mui/icons-material/Check";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { showAlert } from "../../Utils/AlertContext";
import LawyerTopBar from "../LawyerTopBar";
import { AccentCard } from "../../Utils/LawyerPrimitives";

interface Colleague {
  id: number;
  npub: string;
  name: string;
  image?: string;
  location?: string;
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
  const [sentState, setSentState] = useState<Record<number, "consult" | "refer">>({});

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: userRes } = await api.get("/db_api/user");
        const ownNpub: string | undefined = userRes?.user?.npub;

        const { data: raw } = await api.get<{ npub: string; id: number }[]>("/db_api/lawyers");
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return colleagues;
    return colleagues.filter((c) => c.name.toLowerCase().includes(q));
  }, [colleagues, search]);

  const refer = (c: Colleague) => {
    setSentState((prev) => ({ ...prev, [c.id]: "refer" }));
    showAlert(`Referral sent to ${c.name}`, "success");
  };

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <LawyerTopBar activeTab="counsel" />
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 } }}>
          <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
            <Box>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", fontWeight: 500 }}>
                Counsel network
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, maxWidth: 560 }}>
                Consult a colleague outside your practice area, or hand off a matter. Referral fees are
                split per your engagement letter — the platform does not take a cut on counsel-to-counsel
                consults.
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
            sx={{ mt: 3, mb: 2.5, maxWidth: 420 }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
          />

          {loading ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(330px,1fr))", gap: 2.25 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={312} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : filtered.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              No colleagues match that search.
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(330px,1fr))", gap: 2.25 }}>
              {filtered.map((c) => (
                <AccentCard key={c.id} hoverLift sx={{ minHeight: 312 }}>
                  <CardContent sx={{ display: "flex", flexDirection: "column", gap: 1.75, flex: 1 }}>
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

                    <Box sx={{ display: "flex", gap: 1, mt: "auto", flexWrap: "wrap" }}>
                      {sentState[c.id] === "consult" ? (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, color: "success.main", flex: 1 }}>
                          <CheckIcon fontSize="small" />
                          <Typography variant="caption" sx={{ fontWeight: 600 }}>Consult requested</Typography>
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
