// The lawyer's Clients tab: their open matters ten at a time, beside one client's file -- the
// client's name, consultation counts, the bookings waiting on the lawyer (with payment proof,
// Verify and Reject), their sessions past and upcoming, and a Message button that opens Chat.
//
// This runs when a lawyer opens the Clients tab, changes page or filter (All, To verify, Booked)
// or picks a client. It goes wrong as: "Could not load your clients." (the page request failed),
// "No matters yet" shown to a lawyer who has clients, a client shown by a short key instead of a
// name (no profile could be found), "Could not load this client's sessions.", "View payment
// proof" reporting "That proof is no longer stored.", a request that stays after Verify or Reject,
// or the buttons staying greyed out while the answer is sent.

import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import {
  Alert, Avatar, Box, Button, ButtonBase, Chip, Container, IconButton, InputAdornment, Skeleton, TextField,
  ToggleButton, ToggleButtonGroup, Typography, alpha, useMediaQuery, useTheme,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import PersonOutlinedIcon from "@mui/icons-material/PersonOutlined";
import { useIsEmbedded } from "../../../hooks/useAppNavigate";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadataMany } from "../../Utils/NostrUtilsGlobal";
import { InitialsAvatar } from "../../Utils/LawyerPrimitives";
import { PhonePager } from "../../SuperAdmin/hostChrome";
import { showAlert } from "../../Utils/AlertContext";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import { confirmBooking, declineBooking, bookingActionError } from "./bookingActions";
import { usePageTitle } from "../../Chat/unreadTitle";
import {
  allDatesPassed,
  datePassed,
  matterSubline,
  shortNpub,
  splitMatterBookings,
  type LawyerBooking,
  type Matter,
  type MatterFilter,
  type MatterPage,
} from "./clientRoster";

const PAGE_SIZE = 10;
const SESSIONS_SHOWN = 5;
const SERIF = '"Cormorant Garamond", Georgia, serif';
const MONO = '"DM Mono", ui-monospace, monospace';

const FILTERS: { key: MatterFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "verify", label: "To verify" },
  { key: "booked", label: "Booked" },
];

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmt = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : "—");
const whenFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});
const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short" });
const weekdayTimeFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" });

const srOnly = {
  position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap",
} as const;

/** How a client is shown: their profile name once looked up, otherwise a short key. */
function clientLabel(m: Matter, names: Map<string, string>) {
  if (!m.client_npub) return { text: "Unknown client", name: null };
  const name = names.get(m.client_npub) ?? null;
  return { text: name ?? shortNpub(m.client_npub), name };
}

/** The newest thing known about a client, as the embed's card pill. */
function latestStatus(m: Matter): { label: string; color: string } {
  if (m.awaiting_confirmation > 0) return { label: "Pending verification", color: "warning.main" };
  if (m.next_consultation) return { label: "Scheduled", color: "success.main" };
  if (m.last_consultation) return { label: "Completed", color: "text.secondary" };
  return { label: "No sessions", color: "text.secondary" };
}

function ClientAvatar({ name, size }: { name: string | null; size: number }) {
  if (name) return <InitialsAvatar name={name} size={size} />;
  return (
    <Avatar sx={{ width: size, height: size, flexShrink: 0, bgcolor: "primary.main", color: "primary.contrastText" }}>
      <PersonOutlinedIcon sx={{ fontSize: size * 0.5 }} />
    </Avatar>
  );
}

/**
 * One booking waiting on the lawyer, with the controls to answer it.
 *
 * Payment proof is shown inline rather than linked: `confirm_booking`'s own comment describes
 * this tier as "a lawyer reviewing payment proof by hand", and until now nothing rendered the
 * screenshot — so the lawyer was confirming blind. `resolveDocumentUrl` fetches the bytes and
 * wraps them in a blob: URL, keeping the presigned URL's credential out of browser history.
 */
function PendingRequest({
  booking, busy, showPassedTag, onDecide,
}: {
  booking: LawyerBooking;
  busy: boolean;
  showPassedTag: boolean;
  onDecide: (id: number, action: "confirm" | "decline") => void;
}) {
  const embedded = useIsEmbedded();
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [loadingProof, setLoadingProof] = useState(false);

  // Revoked on unmount — a blob: URL holds its bytes until it is.
  useEffect(() => () => { if (proofUrl) URL.revokeObjectURL(proofUrl); }, [proofUrl]);

  const showProof = async () => {
    if (!booking.payment_proof_key) return;
    setLoadingProof(true);
    setProofError(null);
    try {
      const url = await resolveDocumentUrl(booking.payment_proof_key);
      setProofUrl(url ?? null);
      if (!url) setProofError("That proof is no longer stored.");
    } catch (err) {
      setProofError(bookingActionError(err));
    } finally {
      setLoadingProof(false);
    }
  };

  return (
    <Box sx={{ ...(embedded ? { bgcolor: (t) => alpha(t.palette.warning.main, 0.12) } : { border: "1px solid", borderColor: "warning.main" }), borderRadius: "8px", p: 1.5, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5 }}>
      <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
          <Typography sx={{ fontWeight: 600 }}>
            {whenFmt.format(new Date(booking.start_time))}
            {booking.payment_tier ? ` · ${booking.payment_tier}` : ""}
          </Typography>
          {showPassedTag && <Chip size="small" color="error" variant="outlined" label="Date passed" />}
        </Box>
        {booking.reason && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{booking.reason}</Typography>
        )}
        {booking.payment_proof_key ? (
          !proofUrl && (
            <Button size="small" onClick={showProof} disabled={loadingProof} sx={{ textTransform: "none", px: 0 }}>
              {loadingProof ? "Loading proof…" : "View payment proof"}
            </Button>
          )
        ) : (
          <Typography variant="body2" color="text.secondary">No payment proof attached</Typography>
        )}
        {proofUrl && (
          <Box component="img" src={proofUrl} alt="Payment proof" sx={{ display: "block", mt: 1, maxWidth: "100%", borderRadius: 1, ...(!embedded && { border: "1px solid", borderColor: "divider" }) }} />
        )}
        {proofError && <Alert severity="warning" sx={{ py: 0, mt: 1 }}>{proofError}</Alert>}
      </Box>
      <Box sx={{ display: "flex", gap: 1, flex: { xs: "1 1 100%", sm: "0 0 auto" } }}>
        <Button variant="contained" disabled={busy} onClick={() => onDecide(booking.id, "confirm")} sx={{ textTransform: "none", flex: { xs: 1, sm: "none" }, minHeight: 40 }}>
          Verify
        </Button>
        <Button variant="outlined" color="error" disabled={busy} onClick={() => onDecide(booking.id, "decline")} sx={{ textTransform: "none", flex: { xs: 1, sm: "none" }, minHeight: 40 }}>
          Reject
        </Button>
      </Box>
    </Box>
  );
}

function SessionRow({ booking, status, now }: { booking: LawyerBooking; status: "Upcoming" | "Done"; now: number }) {
  const start = new Date(booking.start_time);
  const otherYear = start.getFullYear() !== new Date(now).getFullYear();
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 2, px: 2, py: 1.5, "& + &": { borderTop: 1, borderColor: "divider" } }}>
      <Box sx={{ width: 44, flexShrink: 0, textAlign: "center" }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.08em", lineHeight: 1.4 }}>
          {monthFmt.format(start)}
        </Typography>
        <Typography sx={{ fontFamily: SERIF, fontSize: "1.5rem", lineHeight: 1 }}>{start.getDate()}</Typography>
        {otherYear && <Typography variant="caption" color="text.secondary">{start.getFullYear()}</Typography>}
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 500 }}>Consultation</Typography>
        <Typography variant="body2" color="text.secondary">{weekdayTimeFmt.format(start)}</Typography>
      </Box>
      <Chip
        size="small"
        label={status}
        sx={status === "Upcoming"
          ? { bgcolor: "success.light", color: "success.main", fontWeight: 600 }
          : { bgcolor: "action.selected", color: "text.secondary", fontWeight: 600 }}
      />
    </Box>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  const embedded = useIsEmbedded();
  return (
    <Box sx={{ ...(embedded ? { bgcolor: (t) => alpha(t.palette.text.primary, 0.06) } : { border: 1, borderColor: "divider" }), borderRadius: "8px", px: 1.75, py: 1.25, minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontSize: "0.68rem" }}>
        {label}
      </Typography>
      <Typography sx={{ fontWeight: 600, fontSize: "1.05rem", color }}>{value}</Typography>
    </Box>
  );
}

/**
 * One client's file: who they are, their numbers, the bookings waiting on the lawyer and their
 * sessions, loaded for this matter alone (`?matter_id=`) instead of the lawyer's whole history.
 */
// Shows the chosen client's file. Verify and Reject here answer the client's booking; a failed
// answer shows the server's message and leaves the request in place.
function ClientFile({
  matter, names, isPhone, onBack, onAnswered,
}: {
  matter: Matter;
  names: Map<string, string>;
  isPhone: boolean;
  onBack: () => void;
  onAnswered: () => void;
}) {
  const embedded = useIsEmbedded();
  const [bookings, setBookings] = useState<LawyerBooking[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  /** The slot currently being decided, so only its own buttons disable. */
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    api.get<LawyerBooking[]>("/db_api/lawyer_bookings", { params: { matter_id: matter.id } })
      .then(({ data }) => { if (live) setBookings(data ?? []); })
      .catch((err) => {
        if (!live) return;
        console.warn("Could not load this client's bookings", err);
        setLoadError(true);
      });
    return () => { live = false; };
  }, [matter.id]);

  const decide = async (slotId: number, action: "confirm" | "decline") => {
    setBusyId(slotId);
    try {
      if (action === "confirm") await confirmBooking(slotId);
      else await declineBooking(slotId);
      // A confirmed booking becomes a session; a declined one is cancelled and leaves the file.
      setBookings((prev) => prev && (action === "confirm"
        ? prev.map((b) => (b.id === slotId ? { ...b, attorney_confirmed: true } : b))
        : prev.filter((b) => b.id !== slotId)));
      showAlert(action === "confirm" ? "Booking confirmed" : "Booking declined", "success");
      onAnswered();
    } catch (err) {
      showAlert(bookingActionError(err), "danger");
    } finally {
      setBusyId(null);
    }
  };

  const now = Date.now();
  const label = clientLabel(matter, names);
  const split = bookings ? splitMatterBookings(bookings, now) : null;
  const passedAll = split ? allDatesPassed(split.pending, now) : false;
  const sessions = split
    ? [
      ...split.upcoming.map((b) => ({ b, status: "Upcoming" as const })),
      ...split.past.map((b) => ({ b, status: "Done" as const })),
    ]
    : [];
  const earlier = sessions.length - SESSIONS_SHOWN;

  return (
    <Box
      component="article"
      aria-label="Client file"
      sx={{ flex: "999 1 480px", minWidth: 0, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: "10px", p: { xs: 2, md: 3.5 } }}
    >
      {isPhone && (
        <Button startIcon={<ChevronLeftIcon />} onClick={onBack} sx={{ textTransform: "none", minHeight: 44, ml: -1, mb: 1 }}>
          All clients
        </Button>
      )}

      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
        <ClientAvatar name={label.name} size={isPhone ? 56 : 64} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            component="h3"
            sx={label.name
              ? { fontFamily: SERIF, fontSize: isPhone ? "1.75rem" : "2rem", fontWeight: 500, lineHeight: 1.2, overflowWrap: "anywhere" }
              : { fontFamily: MONO, fontSize: isPhone ? "1.05rem" : "1.2rem", overflowWrap: "anywhere" }}
          >
            {label.text}
          </Typography>
          <Typography variant="body2" color="text.secondary">{matter.title} · opened {fmt(matter.created_at)}</Typography>
          {!label.name && matter.client_npub && (
            <Typography variant="caption" color="text.secondary">This client has no profile name yet.</Typography>
          )}
        </Box>
        {matter.client_npub && (
          <Button
            component={RouterLink}
            to={`/admin/messages?peer=${encodeURIComponent(matter.client_npub)}`}
            variant="outlined"
            startIcon={<ChatBubbleOutlineIcon />}
            sx={{ textTransform: "none", minHeight: 40, flex: { xs: "1 1 100%", sm: "0 0 auto" } }}
          >
            Message
          </Button>
        )}
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1.25, mt: 2.5 }}>
        <Stat label="Consults" value={String(matter.consultations)} />
        <Stat label="Last" value={fmt(matter.last_consultation)} />
        <Stat label="Next" value={fmt(matter.next_consultation)} color={matter.next_consultation ? "success.main" : undefined} />
      </Box>

      {loadError && <Alert severity="warning" sx={{ mt: 3 }}>Could not load this client's sessions.</Alert>}
      {!split && !loadError && <Skeleton variant="rectangular" height={120} sx={{ mt: 3, borderRadius: "8px" }} />}

      {split && split.pending.length > 0 && (
        <Box sx={{ mt: 3.5 }}>
          <Typography variant="caption" color="warning.main" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 700 }}>
            Needs verification · {split.pending.length}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
            These bookings couldn't be checked automatically. Check the payment proof or pro bono code, then verify or reject.
          </Typography>
          {passedAll && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5, px: 1.5, py: 1.25, borderRadius: "8px", bgcolor: "error.light", color: "error.main", fontWeight: 600 }}>
              <AccessTimeIcon fontSize="small" />
              <Typography sx={{ fontWeight: 600, fontSize: "0.9rem" }}>
                {split.pending.length === 1 ? "This date has already passed." : `All ${split.pending.length} dates have already passed.`}
              </Typography>
            </Box>
          )}
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
            {split.pending.map((b) => (
              <PendingRequest
                key={b.id}
                booking={b}
                busy={busyId === b.id}
                showPassedTag={!passedAll && datePassed(b, now)}
                onDecide={decide}
              />
            ))}
          </Box>
        </Box>
      )}

      {split && (
        <Box sx={{ mt: 3.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 700, mb: 1.25 }}>
            Sessions
          </Typography>
          <Box sx={{ ...(!embedded && { border: 1, borderColor: "divider" }), borderRadius: "8px", overflow: "hidden" }}>
            {sessions.slice(0, SESSIONS_SHOWN).map(({ b, status }) => (
              <SessionRow key={b.id} booking={b} status={status} now={now} />
            ))}
            {earlier > 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.25, borderTop: 1, borderColor: "divider" }}>
                + {earlier} earlier {earlier === 1 ? "session" : "sessions"}
              </Typography>
            )}
            {sessions.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1.5 }}>No other sessions yet.</Typography>
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}

/**
 * The lawyer's open matters, one page of `GET /api/matters` at a time, beside the chosen client's
 * file. The server orders and counts the matters, so nothing here re-sorts or infers numbers.
 *
 * The card previously ended in an "Open file" button whose only effect was an alert reading
 * "Opening file · <name>". It opened nothing, so it is gone rather than left to look live.
 */
// Shows the lawyer's clients ten at a time with the To verify and Booked filters, and opens a
// client's file when one is picked (on a phone, on its own screen with "All clients" to go back).
export default function ClientsPage() {
  usePageTitle("Clients");
  const theme = useTheme();
  const embedded = useIsEmbedded();
  // A phone gets fewer per page so the list never becomes a long scroll.
  const pageSize = embedded ? 5 : PAGE_SIZE;
  // The embed is always a phone, whatever width the host's webview reports.
  const isPhone = useMediaQuery(theme.breakpoints.down("md")) || embedded;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<MatterFilter>("all");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<MatterPage | null>(null);
  const [loadError, setLoadError] = useState(false);
  /** Bumped after a booking is answered, so the counts and badges come back from the server. */
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [phoneView, setPhoneView] = useState<"list" | "file">("list");
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const requested = useRef(new Set<string>());
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    api.get<MatterPage>("/api/matters", {
      params: { status: "open", limit: pageSize, offset: page * pageSize, filter },
    })
      .then(({ data: next }) => {
        // A slow answer to an older page or filter must not overwrite the newer one.
        if (seq !== requestSeq.current) return;
        if (!Array.isArray(next?.items)) {
          throw new Error("GET /api/matters answered without a page: is the backend up to date?");
        }
        const lastPage = Math.max(0, Math.ceil(next.total / pageSize) - 1);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(next);
        setLoadError(false);
        setSelectedId((cur) => (cur !== null && next.items.some((m) => m.id === cur) ? cur : next.items[0]?.id ?? null));
      })
      .catch((err) => {
        if (seq !== requestSeq.current) return;
        console.warn("Could not fetch matters", err);
        setLoadError(true);
      });
  }, [filter, page, reload, pageSize]);

  // Names for this page only, each looked up once per visit. One batched query: one request
  // per client is refused by public relays ("too many concurrent REQs").
  useEffect(() => {
    const fresh = [...new Set((data?.items ?? []).map((m) => m.client_npub))]
      .filter((n): n is string => !!n && !requested.current.has(n));
    if (fresh.length === 0) return;
    fresh.forEach((n) => requested.current.add(n));
    const npubByHex = new Map<string, string>();
    for (const n of fresh) {
      const hex = convertToHex(n);
      if (hex) npubByHex.set(hex as string, n);
    }
    fetchMetadataMany([...npubByHex.keys()])
      .then((found) => setNames((prev) => {
        const next = new Map(prev);
        for (const [hex, meta] of found) {
          const npub = npubByHex.get(hex);
          const name = meta?.display_name || meta?.name;
          if (npub && name) next.set(npub, name);
        }
        return next;
      }))
      .catch((err) => console.warn("Could not look up client profiles", err));
  }, [data]);

  const allItems = data?.items ?? [];
  // Search runs over the page on screen: the server has no name search, and names live on relays.
  const needle = query.trim().toLowerCase();
  const items = embedded && needle
    ? allItems.filter((m) => clientLabel(m, names).text.toLowerCase().includes(needle))
    : allItems;
  const selected = allItems.find((m) => m.id === selectedId) ?? null;
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const rangeText = items.length
    ? `${page * pageSize + 1}–${page * pageSize + items.length} of ${total}`
    : "";
  const showList = !isPhone || phoneView === "list";
  const showFile = !!selected && (!isPhone || phoneView === "file");
  const noMatters = data?.counts.all === 0;

  const changeFilter = (next: MatterFilter) => {
    setFilter(next);
    setPage(0);
  };

  return (
    <Box sx={{ minHeight: embedded ? "auto" : "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 }, ...(embedded && { py: 2, px: 2 }) }}>
          {!embedded && (
            <>
              <Typography variant="caption" color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: "0.18em" }}>
                Your Book of Business
              </Typography>
              <Typography sx={{ fontFamily: SERIF, fontSize: "2.3rem", mt: 0.5 }}>
                Clients
              </Typography>
            </>
          )}

          {!embedded && <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 3, mb: 2, flexWrap: "wrap" }}>
            <Typography sx={{ fontFamily: SERIF, fontSize: "1.5rem", fontWeight: 500 }}>
              Active matters
            </Typography>
            {!!data?.awaiting && (
              <Chip size="small" color="warning" label={`${data.awaiting} awaiting your confirmation`} />
            )}
            <Box sx={{ flex: 1, height: "1px", bgcolor: "divider", minWidth: 24 }} />
            {data && (
              <Typography variant="caption" color="text.disabled">
                {data.counts.all} {data.counts.all === 1 ? "matter" : "matters"}
              </Typography>
            )}
          </Box>}

          {loadError && <Alert severity="warning" sx={{ mb: 2 }}>Could not load your clients.</Alert>}

          {noMatters ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              No matters yet — one opens here once a client books a consultation with you.
            </Typography>
          ) : (
            <Box sx={{ display: "flex", gap: 2.5, alignItems: "flex-start" }}>
              {showList && (
                <Box
                  component="section"
                  aria-label="Clients"
                  sx={{ flex: isPhone ? "1 1 100%" : "0 0 340px", minWidth: 0, ...(embedded ? {} : { bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: "10px", overflow: "hidden" }) }}
                >
                  {embedded ? (
                    <Box sx={{ display: "grid", gap: 1.25, pb: 1.5 }}>
                      <TextField
                        type="search"
                        size="small"
                        placeholder="Search name"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        slotProps={{
                          htmlInput: { "aria-label": "Search clients" },
                          input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
                        }}
                        sx={{ "& .MuiInputBase-root": { height: 46, bgcolor: "background.paper" } }}
                      />
                      <Box role="group" aria-label="Filter clients" sx={{ display: "flex", gap: 0.75, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
                        {FILTERS.map((f) => (
                          <Button
                            key={f.key}
                            aria-pressed={filter === f.key}
                            variant={filter === f.key ? "contained" : "outlined"}
                            color={filter === f.key ? "primary" : "inherit"}
                            onClick={() => changeFilter(f.key)}
                            sx={{ flex: "none", borderRadius: 999, textTransform: "none", minHeight: 44, px: 2, gap: 0.75, whiteSpace: "nowrap", ...(filter !== f.key && { borderColor: "divider", color: "text.secondary" }) }}
                          >
                            {f.label}
                            {data && <Box component="span" sx={{ fontSize: "0.75rem" }}>{data.counts[f.key]}</Box>}
                          </Button>
                        ))}
                      </Box>
                    </Box>
                  ) : (
                  <Box sx={{ p: 1.5 }}>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      size="small"
                      value={filter}
                      onChange={(_, next: MatterFilter | null) => next && changeFilter(next)}
                      aria-label="Filter clients"
                    >
                      {FILTERS.map((f) => (
                        <ToggleButton key={f.key} value={f.key} sx={{ textTransform: "none", gap: 0.75, minHeight: isPhone ? 44 : 36 }}>
                          {f.label}
                          {data && (
                            <Box component="span" sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{data.counts[f.key]}</Box>
                          )}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                  </Box>
                  )}

                  {!data && !loadError && Array.from({ length: 4 }, (_, i) => (
                    <Skeleton key={i} variant="rectangular" height={52} sx={{ mx: 1.5, mb: 1, borderRadius: "8px" }} />
                  ))}
                  {data && items.length === 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 3, textAlign: "center", borderTop: 1, borderColor: "divider" }}>
                      No clients match this filter.
                    </Typography>
                  )}
                  {items.map((m) => {
                    const label = clientLabel(m, names);
                    const on = !isPhone && m.id === selectedId;
                    if (embedded) {
                      const status = latestStatus(m);
                      return (
                        <ButtonBase
                          key={m.id}
                          data-testid="client-card"
                          onClick={() => { setSelectedId(m.id); setPhoneView("file"); }}
                          sx={{ width: "100%", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", justifyContent: "stretch", gap: 1.25, textAlign: "left", mb: 1.25, p: 1.75, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: "8px" }}
                        >
                          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
                            <InitialsAvatar name={label.text} size={38} />
                            <Box component="span" sx={{ flex: 1, minWidth: 0, fontFamily: SERIF, fontSize: 17, fontWeight: 600, lineHeight: 1.2, overflowWrap: "anywhere" }}>
                              {label.text}
                            </Box>
                            <Box component="span" sx={{ flexShrink: 0, px: 1, py: "3px", borderRadius: 999, backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)", color: status.color, fontFamily: MONO, fontSize: 11, fontWeight: 500, whiteSpace: "nowrap" }}>
                              {status.label}
                            </Box>
                          </Box>
                          <Box component="span" sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", pt: 1.25, fontSize: 13, color: "text.secondary" }}>
                            <Box component="span" sx={{ display: "flex", gap: 0.5 }}>
                              <span>Consults</span>
                              <Box component="span" sx={{ fontFamily: MONO, color: "text.primary", fontWeight: 500 }}>{m.consultations}</Box>
                            </Box>
                            <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 0.25, color: "primary.main" }}>
                              <span>Details</span> <ChevronRightIcon sx={{ fontSize: 16 }} />
                            </Box>
                          </Box>
                        </ButtonBase>
                      );
                    }
                    return (
                      <ButtonBase
                        key={m.id}
                        aria-current={on ? "true" : undefined}
                        onClick={() => { setSelectedId(m.id); setPhoneView("file"); }}
                        sx={{
                          width: "100%", display: "flex", justifyContent: "flex-start", textAlign: "left", gap: 1.5,
                          minHeight: 64, px: 2, py: 1.25, borderTop: 1, borderColor: "divider",
                          bgcolor: on ? alpha(theme.palette.primary.main, 0.09) : "transparent",
                          "&:hover": { bgcolor: on ? alpha(theme.palette.primary.main, 0.12) : "action.hover" },
                        }}
                      >
                        <ClientAvatar name={label.name} size={36} />
                        <Box component="span" sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                          <Box
                            component="span"
                            sx={label.name
                              ? { fontFamily: SERIF, fontSize: "1.1rem", fontWeight: on ? 600 : 500, lineHeight: 1.3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }
                              : { fontFamily: MONO, fontSize: "0.85rem", lineHeight: 1.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                          >
                            {label.text}
                          </Box>
                          <Box component="span" sx={{ fontSize: "0.8rem", color: m.next_consultation ? "success.main" : "text.secondary", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {matterSubline(m, fmt)}
                          </Box>
                        </Box>
                        {m.awaiting_confirmation > 0 && (
                          <Box component="span" sx={{ flexShrink: 0, minWidth: 24, height: 24, px: 0.75, borderRadius: "12px", bgcolor: "warning.main", color: "warning.contrastText", fontSize: "0.75rem", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>
                            {m.awaiting_confirmation}
                            <Box component="span" sx={srOnly}> to verify</Box>
                          </Box>
                        )}
                        {isPhone && <ChevronRightIcon fontSize="small" sx={{ color: "text.secondary" }} />}
                      </ButtonBase>
                    );
                  })}

                  {data && items.length > 0 && embedded && (
                    <PhonePager page={page} pageCount={pageCount} onChange={setPage} />
                  )}
                  {data && items.length > 0 && !embedded && (
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: 1.5, borderTop: 1, borderColor: "divider" }}>
                      <IconButton
                        aria-label="Previous page"
                        disabled={page === 0}
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        sx={{ border: 1, borderColor: "divider", borderRadius: "8px", width: isPhone ? 44 : 40, height: isPhone ? 44 : 40 }}
                      >
                        <ChevronLeftIcon />
                      </IconButton>
                      <Typography variant="body2" color="text.secondary" sx={{ flex: 1, textAlign: "center" }}>{rangeText}</Typography>
                      <IconButton
                        aria-label="Next page"
                        disabled={page >= pageCount - 1}
                        onClick={() => setPage((p) => p + 1)}
                        sx={{ border: 1, borderColor: "divider", borderRadius: "8px", width: isPhone ? 44 : 40, height: isPhone ? 44 : 40 }}
                      >
                        <ChevronRightIcon />
                      </IconButton>
                    </Box>
                  )}
                </Box>
              )}

              {showFile && selected && (
                <ClientFile
                  key={selected.id}
                  matter={selected}
                  names={names}
                  isPhone={isPhone}
                  onBack={() => setPhoneView("list")}
                  onAnswered={() => setReload((n) => n + 1)}
                />
              )}
            </Box>
          )}
        </Container>
      </Box>
    </Box>
  );
}
