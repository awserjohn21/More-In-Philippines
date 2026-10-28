// The lawyer's Counsel tab: a directory of colleague lawyers searchable by practice area, with
// "Request consult" to book a colleague, "Refer a matter" to hand one of the lawyer's own open
// matters to a colleague, and the referrals received and sent, where a received one can be
// accepted or declined.
//
// This runs when a lawyer opens the Counsel tab, sends a referral, or answers one. It goes wrong
// as: an empty directory ("No colleagues match that search." or "No colleagues practise" an area),
// "Refer a matter" offering no matter to choose, a referral that fails with an error message, an
// Accept or Decline that does nothing, or the referring lawyer never being told it was accepted.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useEmbedSheet } from '../../Routes/EmbedSheet';
import {
  Alert, Avatar, Box, Chip, Container, Typography, CardContent, Button, TextField,
  InputAdornment, Skeleton, Dialog, DialogTitle, DialogContent, DialogActions,
  MenuItem, Stack,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import CheckIcon from "@mui/icons-material/Check";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { notifyLawyer, referralDmBody, referralAcceptedDmBody } from "../../Utils/notifyMessaging";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { directoryLawyerName } from "../../Utils/npubDisplay";
import { showAlert } from "../../Utils/AlertContext";
import { AccentCard } from "../../Utils/LawyerPrimitives";
import { usePracticeAreas } from "../../Utils/practiceAreas";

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

/** One of my own open matters, offered for referral. From `GET /api/matters?status=open`. */
interface ReferableMatter {
  id: number;
  client_npub: string | null;
  title: string;
  created_at: string;
}

/** A referral row as `GET /api/referrals` returns it. */
interface Referral {
  id: number;
  referring_lawyer_id: number;
  referred_to_lawyer_id: number;
  matter_id: number | null;
  note: string | null;
  status: "pending" | "accepted" | "declined";
  created_at: string;
  referring_lawyer_npub: string | null;
  referred_to_lawyer_npub: string | null;
  client_npub: string | null;
  matter_title: string | null;
}

/**
 * Counsel network directory. "Request consult" reuses the exact same real
 * booking flow clients use (/book/:lawyerId) — a lawyer booking a colleague
 * produces a real lawyer_time_slots row, which lands in that colleague's
 * real Home-tab Requests rail, same accept/decline path. No separate
 * request/acceptance system was built, per the user's explicit direction.
 *
 * "Refer a matter" persists (migration 064, rewired onto `matters` by 076): a referral
 * names a colleague and one of the referring lawyer's own open matters.
 *
 * **Accepting hands the matter over, but settles nothing financially.** The matter moves
 * to the recipient's caseload; the two lawyers then agree the fee between themselves in
 * chat. The client paid the referring lawyer and no fee-split mechanism exists — on-chain
 * payouts resolve the payee at forward time, but custodial Lightning captures the wallet
 * on the invoice and direct/split payments never touch the platform at all, so there is
 * no one mechanism to move money through. The UI says this in both directions rather than
 * implying a transfer that will not happen.
 */
// Shows colleague lawyers and this lawyer's referrals. Sending a referral and answering one both
// show a success or an error message; accepting moves the matter into the accepting lawyer's
// caseload and tells the referring lawyer by message.
export default function CounselPage() {
  const { areas: allAreas } = usePracticeAreas();
  const sheet = useEmbedSheet();
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /** `null` = no practice-area filter. */
  const [area, setArea] = useState<string | null>(null);
  /** Only tracks the consult click, which navigates away — referral state comes from the server. */
  const [sentState, setSentState] = useState<Record<number, "consult">>({});
  const [sent, setSent] = useState<Referral[]>([]);
  const [received, setReceived] = useState<Referral[]>([]);
  /** The colleague whose refer-a-matter dialog is open. */
  const [referTarget, setReferTarget] = useState<Colleague | null>(null);
  const [myMatters, setMyMatters] = useState<ReferableMatter[]>([]);
  const [chosenMatter, setChosenMatter] = useState<string>("");
  const [referNote, setReferNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actingId, setActingId] = useState<number | null>(null);

  const loadReferrals = useCallback(async () => {
    // Settled, not all-or-nothing: one direction failing must not hide the other.
    const [sentRes, recvRes] = await Promise.allSettled([
      api.get<Referral[]>("/api/referrals", { params: { role: "sent" } }),
      api.get<Referral[]>("/api/referrals", { params: { role: "received" } }),
    ]);
    if (sentRes.status === "fulfilled") setSent(sentRes.value.data ?? []);
    if (recvRes.status === "fulfilled") setReceived(recvRes.value.data ?? []);
    if (sentRes.status === "rejected" && recvRes.status === "rejected") {
      console.warn("Could not load referrals", sentRes.reason);
    }
  }, []);

  useEffect(() => { void loadReferrals(); }, [loadReferrals]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const { data: userRes } = await api.get("/db_api/user");
        const ownNpub: string | undefined = userRes?.user?.npub;

        const { data: raw } = await api.get<{ npub: string; id: number; specialization?: string[]; nostr_display_name?: string | null; verified_name?: string | null }[]>(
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
              name: meta?.display_name || meta?.name || directoryLawyerName(l),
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
    return allAreas.filter((a) => present.has(a));
  }, [colleagues, allAreas]);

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
    if (area && !availableAreas.includes(area)) setArea(null);
  }, [area, availableAreas]);

  /** Opens the picker. The matter is one of my own open matters, so the list has to load first.
   *  The backend only accepts an open matter of mine, so asking for exactly those keeps the
   *  picker from offering a choice that cannot be submitted. */
  const openReferDialog = async (c: Colleague) => {
    setReferTarget(c);
    setChosenMatter("");
    setReferNote("");
    try {
      const { data } = await api.get<ReferableMatter[]>("/api/matters", { params: { status: "open" } });
      setMyMatters(data ?? []);
    } catch (err) {
      console.warn("Could not load matters to refer", err);
      setMyMatters([]);
    }
  };

  const submitReferral = async () => {
    if (!referTarget || !chosenMatter) return;
    setSubmitting(true);
    try {
      await api.post("/api/referrals", {
        referred_to_lawyer_id: referTarget.id,
        matter_id: Number(chosenMatter),
        note: referNote.trim() || undefined,
      });
      // Best-effort nudge so it does not sit unseen until they next open this tab. Never
      // treated as delivery: notifyLawyer returns false for a nip-07 signer.
      void notifyLawyer(referTarget.npub, referralDmBody()).catch(() => {});
      showAlert(`Referral sent to ${referTarget.name}. Agree the fee with them in chat.`, "success");
      setReferTarget(null);
      await loadReferrals();
    } catch (err) {
      // A repeat referral of the same matter to the same colleague is refused by name, so it
      // reads as "already sent" rather than as a malformed request.
      const message = extractApiErrorCode(err) === "REFERRAL_ALREADY_SENT"
        ? `You have already referred this matter to ${referTarget.name}.`
        : extractApiError(err);
      showAlert(message, "danger");
    } finally {
      setSubmitting(false);
    }
  };

  const respond = async (r: Referral, status: "accepted" | "declined") => {
    setActingId(r.id);
    try {
      await api.post(`/api/referrals/${r.id}/respond`, { status });
      if (status === "accepted" && r.referring_lawyer_npub) {
        void notifyLawyer(r.referring_lawyer_npub, referralAcceptedDmBody()).catch(() => {});
      }
      showAlert(
        status === "accepted"
          ? "Referral accepted — the matter is now in your caseload. Settle the fee with the referring lawyer in chat; nothing is transferred automatically."
          : "Referral declined.",
        status === "accepted" ? "success" : "info",
      );
      await loadReferrals();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setActingId(null);
    }
  };

  /**
   * npub -> display name, built from the directory this page already loaded. The referring
   * lawyer is by definition an approved lawyer, so they are always in `colleagues` — which
   * means a referral can show a real name for no extra fetch. Falls back to a shortened npub
   * when the name hasn't resolved (unreachable relay, no kind-0 profile).
   */
  const nameByNpub = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of colleagues) if (c.name !== c.npub) map.set(c.npub, c.name);
    return map;
  }, [colleagues]);

  const lawyerLabel = (npub: string | null) => {
    if (!npub) return "a colleague";
    return nameByNpub.get(npub) ?? `${npub.slice(0, 12)}…`;
  };

  /** Referrals I have already sent, by colleague, so a card can show its real state. */
  const sentByLawyer = useMemo(() => {
    const map = new Map<number, Referral>();
    for (const r of sent) {
      const existing = map.get(r.referred_to_lawyer_id);
      // Newest wins — the list is already created_at DESC.
      if (!existing) map.set(r.referred_to_lawyer_id, r);
    }
    return map;
  }, [sent]);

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
                Hand off matters to specialists in other practice areas. The client&apos;s payment stays
                with you; you and the colleague agree any fee between yourselves in chat. The platform
                moves nothing and takes no cut on attorney-to-attorney referrals.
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
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%),1fr))", gap: 3.5 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={312} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : null}

          {/* Referred to me — above the directory because it is the only part of this page
              that needs an answer. Only pending ones: an answered referral is history. */}
          {received.filter((r) => r.status === "pending").length > 0 && (
            <Box sx={{ mb: 4 }}>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.4rem", mb: 1.5 }}>
                Referred to me
              </Typography>
              <Stack spacing={1.5}>
                {received.filter((r) => r.status === "pending").map((r) => (
                  <AccentCard key={r.id}>
                    <CardContent sx={{ display: "flex", gap: 2, flexWrap: "wrap", alignItems: "center" }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          From {lawyerLabel(r.referring_lawyer_npub)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          {r.matter_title ? `Matter: ${r.matter_title}` : "Matter no longer available"}
                          {r.client_npub ? ` · client ${r.client_npub.slice(0, 12)}…` : ""}
                        </Typography>
                        {r.note && (
                          <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: "pre-wrap" }}>
                            {r.note}
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ display: "flex", gap: 1, flexShrink: 0 }}>
                        <Button
                          size="small"
                          variant="contained"
                          disabled={actingId === r.id}
                          onClick={() => void respond(r, "accepted")}
                          sx={{ minHeight: { xs: 44, sm: "auto" } }}
                        >
                          Accept
                        </Button>
                        <Button
                          size="small"
                          variant="outlined"
                          color="warning"
                          disabled={actingId === r.id}
                          onClick={() => void respond(r, "declined")}
                          sx={{ minHeight: { xs: 44, sm: "auto" } }}
                        >
                          Decline
                        </Button>
                      </Box>
                    </CardContent>
                  </AccentCard>
                ))}
              </Stack>
              {/* Said once, here, because accepting is the moment the expectation forms. */}
              <Alert severity="info" sx={{ mt: 1.5 }}>
                Accepting moves the matter into your caseload and tells the referring lawyer. The
                client paid them, and the fee is settled between the two of you in chat — nothing
                is transferred automatically.
              </Alert>
            </Box>
          )}

          {loading ? null : filtered.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              {area && search.trim()
                ? `No colleagues in ${area} match that search.`
                : area
                  ? `No colleagues practise ${area}.`
                  : "No colleagues match that search."}
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%),1fr))", gap: 3.5 }}>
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
                      ) : sentByLawyer.get(c.id) ? (
                        // Server state, so it survives a reload — the old local flag did not, and
                        // claimed "awaiting their response" for something never sent.
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flex: 1,
                                   color: sentByLawyer.get(c.id)!.status === "declined" ? "text.secondary" : "success.main" }}>
                          <CheckIcon fontSize="small" />
                          <Typography variant="caption" sx={{ fontWeight: 600 }}>
                            {sentByLawyer.get(c.id)!.status === "pending" ? "Referral sent — awaiting reply"
                              : sentByLawyer.get(c.id)!.status === "accepted" ? "Referral accepted"
                              : "Referral declined"}
                          </Typography>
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
                              sheet.open(`/book/${c.id}`, { lawyer: { id: c.id.toString(), npub: c.npub, name: c.name } });
                            }}
                          >
                            Request consult
                          </Button>
                          <Button size="small" variant="text" onClick={() => void openReferDialog(c)}>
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

      <Dialog open={referTarget !== null} onClose={() => setReferTarget(null)} fullWidth maxWidth="sm">
        <DialogTitle>Refer a matter to {referTarget?.name}</DialogTitle>
        <DialogContent>
          {/* The matter is one of my own open matters — the case entity that ties a client to
              the lawyer handling their work. */}
          {myMatters.length === 0 ? (
            <Alert severity="info">
              You have no open matters to refer. A matter opens when a client books a
              consultation with you, and a referral hands one of them to a colleague.
            </Alert>
          ) : (
            <>
              <TextField
                select
                fullWidth
                label="Which matter"
                value={chosenMatter}
                onChange={(e) => setChosenMatter(e.target.value)}
                sx={{ mt: 1, mb: 2 }}
              >
                {myMatters.map((m) => (
                  <MenuItem key={m.id} value={String(m.id)}>
                    {m.title}
                    {m.client_npub ? ` · ${m.client_npub.slice(0, 12)}…` : ""}
                    {` · opened ${new Date(m.created_at).toLocaleDateString()}`}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                fullWidth
                multiline
                minRows={3}
                label="Note for your colleague (optional)"
                value={referNote}
                onChange={(e) => setReferNote(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 1000 } }}
              />
              <Alert severity="info" sx={{ mt: 2 }}>
                This notifies {referTarget?.name}, and the matter moves to their caseload if they
                accept. The client's payment stays with you — agree any fee between yourselves in
                chat.
              </Alert>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReferTarget(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={!chosenMatter || submitting || myMatters.length === 0}
            onClick={() => void submitReferral()}
          >
            {submitting ? "Sending…" : "Send referral"}
          </Button>
        </DialogActions>
      </Dialog>
      {sheet.element}
    </Box>
  );
}
