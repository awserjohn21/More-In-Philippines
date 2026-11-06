// The lawyer's Counsel tab: a directory of colleague lawyers, nine to a page, searchable by name
// and filterable by practice area, with "Refer a matter" to hand one of the lawyer's own open
// matters to a colleague and "Book consult" to book one. Beside it, the referrals received
// (accept or decline, plus earlier answers) and the referrals sent with their status. Only the
// page on screen is loaded: the server sends nine colleagues and only their profiles are looked up.
//
// This runs when a lawyer opens the Counsel tab, pages through colleagues, sends a referral, or
// answers one. It goes wrong as: "Could not load colleagues.", an empty directory ("No colleagues
// match that search." or "No colleagues practise" an area), colleagues showing as bare npubs or
// "Profile not filled in yet", "Refer a matter" offering no matter to choose, a referral that fails
// with an error message, an Accept or Decline that does nothing, or the referring lawyer never
// being told it was accepted.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEmbedSheet } from '../../Routes/EmbedSheet';
import { useIsEmbedded } from "../../../hooks/useAppNavigate";
import { embedCardSx, embedEmptySx, embedFilterSx, embedSectionSx, embedTitleSx } from "../../Routes/embedPatterns";
import {
  Alert, Avatar, Box, Chip, Container, Typography, Button, TextField,
  InputAdornment, Skeleton, Dialog, DialogTitle, DialogContent, DialogActions, Drawer,
  MenuItem, ToggleButton, ToggleButtonGroup, useMediaQuery, useTheme, alpha, lighten,
  type Theme,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import FilterListIcon from "@mui/icons-material/FilterList";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { convertToHex, fetchMetadataMany, type Metadata } from "../../Utils/NostrUtilsGlobal";
import { directoryLawyerName } from "../../Utils/npubDisplay";
import { showAlert } from "../../Utils/AlertContext";
import { usePracticeAreas } from "../../Utils/practiceAreas";
import { Pager, PhonePager } from "../../SuperAdmin/hostChrome";
import { usePageTitle } from "../../Chat/unreadTitle";
import { EmbedCardSkeletons } from "../../Routes/EmbedSkeletons";

const PAGE_SIZE = 9;
/** Search waits this long after the last keystroke, so typing a name is one request, not one per letter. */
const SEARCH_PAUSE_MS = 300;
const SERIF = '"Cormorant Garamond", Georgia, serif';

/** Two chips fit side by side on a card only while their names stay short; past this many
 *  characters the second one becomes "+n" instead of being clipped mid-word. */
const CHIP_CHAR_BUDGET = 26;

interface Colleague {
  id: number;
  npub: string;
  name: string;
  /** False when `name` is only a shortened npub: nothing to show a person by. */
  named: boolean;
  image?: string;
  location?: string;
  /** From `GET /db_api/lawyers`, which aggregates `lawyer_practice_areas` server-side.
   *  Sourced from Postgres rather than the Nostr kind-0 `specialization` field, so it is
   *  present even for a colleague whose relay metadata has not resolved. */
  practiceAreas: string[];
  /** The relay lookup has answered, so a missing location really is missing, not still loading. */
  profileReady: boolean;
}

interface LawyerRow {
  npub: string;
  id: number;
  specialization?: string[];
  nostr_display_name?: string | null;
  verified_name?: string | null;
}

/** `GET /db_api/lawyers` with paging options: one page and the count across pages. */
interface LawyerPage {
  items: LawyerRow[];
  total: number;
}

/** One of my own open matters, offered for referral. From `GET /api/matters?status=open`. */
interface ReferableMatter {
  id: number;
  client_npub: string | null;
  title: string;
  created_at: string;
}

type ReferralStatus = "pending" | "accepted" | "declined";

/** A referral row as `GET /api/referrals` returns it. */
interface Referral {
  id: number;
  referring_lawyer_id: number;
  referred_to_lawyer_id: number;
  matter_id: number | null;
  note: string | null;
  status: ReferralStatus;
  created_at: string;
  referring_lawyer_npub: string | null;
  referred_to_lawyer_npub: string | null;
  client_npub: string | null;
  matter_title: string | null;
}

const AREA_COLOR_KEY: Record<string, keyof Theme["palette"]["practiceAreas"]> = {
  "Corporate & M&A": "corporate",
  "Litigation": "litigation",
  "Family & Estate": "family",
  "Real Estate": "realEstate",
  "Labor & Employment": "labor",
  "Immigration": "immigration",
  "Criminal Defense": "criminal",
};

/** The practice-area palette is tuned for light grounds (Litigation is near-black teal), so
 *  dark mode lightens it rather than drawing dots that vanish. */
function areaDotColor(theme: Theme, area: string): string {
  const key = AREA_COLOR_KEY[area];
  if (!key) return theme.palette.text.secondary;
  const color = theme.palette.practiceAreas[key];
  return theme.palette.mode === "dark" ? lighten(color, 0.4) : color;
}

/** An area in the filter: its dot, as on the cards, then its name. `null` is "All practice areas". */
function AreaOption({ area }: { area: string | null }) {
  const theme = useTheme();
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1, minWidth: 0 }}>
      <Box
        component="span"
        aria-hidden="true"
        sx={{
          width: 8, height: 8, borderRadius: "50%", flexShrink: 0, boxSizing: "border-box",
          ...(area ? { bgcolor: areaDotColor(theme, area) } : { border: "1.5px solid", borderColor: "text.secondary" }),
        }}
      />
      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {area ?? "All practice areas"}
      </Box>
    </Box>
  );
}

const visuallyHiddenSx = {
  position: "absolute", width: "1px", height: "1px", margin: "-1px", padding: 0,
  overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0,
} as const;

const STATUS_LABEL: Record<ReferralStatus, string> = {
  pending: "Awaiting reply",
  accepted: "Accepted",
  declined: "Declined",
};

function statusColors(theme: Theme, status: ReferralStatus) {
  const dark = theme.palette.mode === "dark";
  if (status === "declined") {
    return { color: "text.secondary", bgcolor: alpha(theme.palette.text.primary, dark ? 0.1 : 0.06) };
  }
  const tone = status === "pending" ? theme.palette.warning : theme.palette.success;
  // `.dark` in light mode: the `.main` shades sit under 4.5:1 on their own tint.
  return { color: dark ? tone.main : tone.dark, bgcolor: alpha(tone.main, dark ? 0.16 : 0.14) };
}

const STATUS_ICON = { pending: AccessTimeIcon, accepted: CheckIcon, declined: CloseIcon };

function StatusPill({ status, label, tall = false }: { status: ReferralStatus; label?: string; tall?: boolean }) {
  const theme = useTheme();
  const Icon = STATUS_ICON[status];
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 0.6,
        flexShrink: 0, whiteSpace: "nowrap", fontWeight: 600, boxSizing: "border-box",
        ...(tall
          ? { minHeight: 44, px: 0.75, borderRadius: "8px", fontSize: "0.82rem" }
          : { height: 28, px: 1.25, borderRadius: "14px", fontSize: "0.78rem" }),
        ...statusColors(theme, status),
      }}
    >
      <Icon sx={{ fontSize: 15 }} />
      {label ?? STATUS_LABEL[status]}
    </Box>
  );
}

function CountBadge({ count, attention }: { count: number; attention: boolean }) {
  return (
    <Box
      component="span"
      sx={(t) => ({
        minWidth: 22, height: 22, px: 0.85, ml: 1, boxSizing: "border-box", borderRadius: "11px",
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        fontSize: "0.75rem", fontWeight: 600,
        ...(attention
          ? statusColors(t, "pending")
          : { color: "text.secondary", bgcolor: alpha(t.palette.text.primary, t.palette.mode === "dark" ? 0.1 : 0.06) }),
      })}
    >
      {count}
    </Box>
  );
}

/** On each button, not the group: the theme's selected toggle is a cream fill with dark ink,
 *  and only the button's own `sx` reliably comes after it. This one is the card colour, so the
 *  ink must follow too, or the selected label disappears in dark mode. */
const referralTabSx = {
  border: 0, borderRadius: "7px !important", textTransform: "none", fontSize: "0.9rem", color: "text.primary",
  "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "brand.card", color: "text.primary", fontWeight: 600, boxShadow: 1 },
} as const;

// Inside the app: the phone app's filter pills instead of a segmented box.
const embedReferralPillSx = {
  minHeight: 44, gap: 0.75, border: "1px solid", borderColor: "divider", borderRadius: "999px !important", textTransform: "none",
  fontSize: 14, fontWeight: 500, color: "text.primary",
  "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText", borderColor: "primary.main" },
} as const;

const panelHeadingSx = { fontFamily: SERIF, fontSize: "1.45rem", fontWeight: 600, lineHeight: 1.2 };
const rowRuleSx = { mt: 2, pt: 2, borderTop: 1, borderColor: "divider" };
const actionButtonSx = { minHeight: 44, px: 0.75, textTransform: "none", fontSize: "0.85rem", whiteSpace: "nowrap" };

/**
 * Counsel network directory. "Book consult" reuses the exact same real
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
// Shows colleague lawyers a page at a time, and this lawyer's referrals received and sent.
// Sending a referral and answering one both show a success or an error message; accepting moves
// the matter into the accepting lawyer's caseload and tells the referring lawyer by message.
export default function CounselPage() {
  usePageTitle("Counsel");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { areas: allAreas } = usePracticeAreas();
  const sheet = useEmbedSheet();
  const embedded = useIsEmbedded();
  // A phone gets fewer per page so the directory never becomes a long scroll.
  const pageSize = embedded ? 5 : PAGE_SIZE;
  /** `undefined` until `/db_api/user` answers; `null` when it gave no npub. */
  const [ownNpub, setOwnNpub] = useState<string | null | undefined>(undefined);
  const [rows, setRows] = useState<LawyerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  /** Relay profiles by npub, for the colleagues and referral rows that have been on screen. */
  const [profiles, setProfiles] = useState<Map<string, Metadata>>(() => new Map());
  /** npubs whose relay lookup has answered, found or not. */
  const [lookedUp, setLookedUp] = useState<Set<string>>(() => new Set());
  const requested = useRef(new Set<string>());
  /** Saved names from every page loaded so far, so referral rows can show a name without a lookup. */
  const savedNames = useRef(new Map<string, string>());
  const requestSeq = useRef(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  /** `null` = no practice-area filter. */
  const [area, setArea] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState<"received" | "sent">("received");
  /** Colleagues booked from this page's sheet; referral state comes from the server. */
  const [sentState, setSentState] = useState<Record<number, "consult">>({});
  // Set on tapping Book, but only counts once the sheet hands back its "booked" notice: a sheet
  // closed half way must not leave the card saying the consult is booked.
  const bookingFor = useRef<number | null>(null);
  const { notice: sheetNotice, clearNotice } = sheet;
  useEffect(() => {
    if (!sheetNotice) return;
    const id = bookingFor.current;
    if (id !== null) setSentState((prev) => ({ ...prev, [id]: "consult" }));
    bookingFor.current = null;
    clearNotice();
  }, [sheetNotice, clearNotice]);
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
    api.get("/db_api/user")
      .then(({ data }) => { if (mounted) setOwnNpub(data?.user?.npub ?? null); })
      .catch((err) => {
        console.warn("Could not load the signed-in user", err);
        if (mounted) setOwnNpub(null);
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const q = search.trim();
    if (q === debouncedSearch) return;
    // Both in one timeout so React batches them into a single page request.
    const timer = setTimeout(() => { setDebouncedSearch(q); setPage(0); }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  // One page from the server: nine colleagues, never the whole directory.
  useEffect(() => {
    if (ownNpub === undefined) return;
    const seq = ++requestSeq.current;
    setPageLoading(true);
    const params: Record<string, string | number> = { limit: pageSize, offset: page * pageSize };
    if (ownNpub) params.exclude = ownNpub;
    if (debouncedSearch) params.q = debouncedSearch;
    if (area) params.specialization = area;
    api.get<LawyerPage>("/db_api/lawyers", { params })
      .then(({ data }) => {
        // A slow answer to an older page or search must not overwrite the newer one.
        if (seq !== requestSeq.current) return;
        if (!Array.isArray(data?.items)) {
          throw new Error("GET /db_api/lawyers answered without a page: is the backend up to date?");
        }
        const lastPage = Math.max(0, Math.ceil(data.total / pageSize) - 1);
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        for (const l of data.items) {
          const saved = [l.verified_name, l.nostr_display_name].find((v) => v && v.trim());
          if (saved) savedNames.current.set(l.npub, saved.trim());
        }
        setRows(data.items);
        setTotal(data.total);
        setLoadError(false);
      })
      .catch((err) => {
        if (seq !== requestSeq.current) return;
        console.warn("Could not fetch counsel directory", err);
        setLoadError(true);
      })
      .finally(() => {
        if (seq !== requestSeq.current) return;
        setPageLoading(false);
        setLoadedOnce(true);
      });
  }, [ownNpub, page, area, debouncedSearch, pageSize]);

  /** Looks up relay profiles for these npubs, each at most once per visit. One batched query:
   *  one request per lawyer is refused by public relays ("too many concurrent REQs"). */
  const lookUpProfiles = useCallback((npubs: (string | null)[]) => {
    const fresh = [...new Set(npubs)].filter((n): n is string => !!n && !requested.current.has(n));
    if (fresh.length === 0) return;
    fresh.forEach((n) => requested.current.add(n));
    const npubByHex = new Map<string, string>();
    for (const n of fresh) {
      const hex = convertToHex(n);
      if (hex) npubByHex.set(hex as string, n);
    }
    fetchMetadataMany([...npubByHex.keys()])
      .then((found) => setProfiles((prev) => {
        const next = new Map(prev);
        for (const [hex, meta] of found) {
          const npub = npubByHex.get(hex);
          if (npub) next.set(npub, meta);
        }
        return next;
      }))
      .catch((err) => console.warn("Could not look up colleague profiles", err))
      .finally(() => setLookedUp((prev) => new Set([...prev, ...fresh])));
  }, []);

  useEffect(() => { lookUpProfiles(rows.map((l) => l.npub)); }, [rows, lookUpProfiles]);

  // The referral rows on the open tab may name colleagues on another page; they are on screen
  // too, so they get their own lookup.
  const panelNpubs = useMemo(
    () => (tab === "received"
      ? received.map((r) => r.referring_lawyer_npub)
      : sent.map((r) => r.referred_to_lawyer_npub)),
    [tab, received, sent],
  );
  useEffect(() => { lookUpProfiles(panelNpubs); }, [panelNpubs, lookUpProfiles]);

  const pageRows = rows.map((l): Colleague => {
    const meta = profiles.get(l.npub);
    const relayName = meta?.display_name || meta?.name;
    return {
      id: l.id,
      npub: l.npub,
      name: relayName || directoryLawyerName(l),
      named: !!relayName || savedNames.current.has(l.npub),
      image: meta?.picture || undefined,
      location: meta?.address || undefined,
      practiceAreas: l.specialization ?? [],
      profileReady: lookedUp.has(l.npub),
    };
  });

  const chooseArea = (next: string | null) => {
    setArea(next);
    setPage(0);
  };

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const rangeStart = safePage * pageSize + 1;
  const rangeEnd = safePage * pageSize + pageRows.length;
  // Blank cells keep a short last page three rows tall, so the pager does not jump between pages.
  const fillerCount = pageCount > 1 && !embedded ? pageSize - pageRows.length : 0;
  const showCards = loadedOnce && !loadError;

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

  /** A referral row's name: its relay profile (looked up for the rows on screen), else a saved
   *  name from a page already loaded, else a shortened npub (unreachable relay, no profile). */
  const lawyerLabel = (npub: string | null) => {
    if (!npub) return "a colleague";
    const meta = profiles.get(npub);
    return meta?.display_name || meta?.name || savedNames.current.get(npub) || `${npub.slice(0, 12)}…`;
  };

  /** Referrals I have already sent, by colleague, so a card can show its real state. */
  const sentByLawyer = useMemo(() => {
    const map = new Map<number, Referral>();
    for (const r of sent) {
      // Newest wins — the list is already created_at DESC.
      if (!map.has(r.referred_to_lawyer_id)) map.set(r.referred_to_lawyer_id, r);
    }
    return map;
  }, [sent]);

  const pendingReceived = received.filter((r) => r.status === "pending");
  const answeredReceived = received.filter((r) => r.status !== "pending");

  const searchSx = { "& .MuiInputBase-root": { height: 46, bgcolor: "brand.card", borderRadius: "10px" } };

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1320, py: { xs: 3, md: 4 } }}>
          {embedded && <Typography component="h1" sx={[embedTitleSx, { mb: 2 }]}>Counsel</Typography>}
          {!embedded && <>
          <Typography component="h1" sx={{ fontFamily: SERIF, fontSize: { xs: "2rem", md: "2.6rem" }, fontWeight: 500, lineHeight: 1.1 }}>
            Counsel network
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 1, maxWidth: 620 }}>
            Hand a matter to a specialist, or book time with one.
          </Typography>
          </>}

          <Box sx={{ mt: embedded ? 0 : 3.5, display: "flex", flexDirection: { xs: "column", md: "row" }, alignItems: "stretch", gap: 3.5 }}>
            <Box component="section" aria-label="Colleagues" sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2.25 }}>
              <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
                <TextField
                  type="search"
                  size="small"
                  placeholder="Search by name"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  sx={{ flex: "1 1 240px", minWidth: 0, ...searchSx }}
                  slotProps={{
                    htmlInput: { "aria-label": "Search colleagues" },
                    input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
                  }}
                />
                {embedded ? (
                  <Box
                    role="group"
                    aria-label="Practice area"
                    sx={{ flex: "1 1 100%", display: "flex", gap: 0.75, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
                  >
                    {[null, ...allAreas].map((a) => (
                      <Button
                        key={a ?? "all"}
                        aria-pressed={area === a}
                        onClick={() => chooseArea(a)}
                        sx={embedFilterSx(area === a)}
                      >
                        {a ?? "All areas"}
                      </Button>
                    ))}
                  </Box>
                ) : (
                <TextField
                  select
                  size="small"
                  label="Practice area"
                  value={area ?? "all"}
                  onChange={(e) => chooseArea(e.target.value === "all" ? null : e.target.value)}
                  sx={{ flex: "0 1 260px", minWidth: 200, ...searchSx }}
                  slotProps={{
                    // Still named for screen readers, but not drawn: a floating label cut a notch
                    // into the border and made this box look unlike the search box beside it.
                    inputLabel: { sx: visuallyHiddenSx },
                    input: {
                      notched: false,
                      startAdornment: <InputAdornment position="start"><FilterListIcon fontSize="small" /></InputAdornment>,
                    },
                    select: {
                      renderValue: (value) => <AreaOption area={value === "all" ? null : String(value)} />,
                      MenuProps: { slotProps: { paper: { sx: { mt: 0.5, borderRadius: "10px" } } } },
                    },
                  }}
                >
                  <MenuItem value="all"><AreaOption area={null} /></MenuItem>
                  {/* The whole vocabulary, practised or not (the user's call, 2026-10-28): an area
                      nobody practises yet answers "No colleagues practise …" rather than hiding. */}
                  {allAreas.map((a) => <MenuItem key={a} value={a}><AreaOption area={a} /></MenuItem>)}
                </TextField>
                )}
              </Box>

              <Box
                aria-busy={pageLoading}
                sx={{
                  display: "grid", gridTemplateColumns: embedded ? "1fr" : "repeat(auto-fill, minmax(min(250px, 100%), 1fr))", gridAutoRows: embedded ? "auto" : "1fr", gap: 2,
                  // The page being left stays in place, dimmed, until the next one arrives: no skeleton flash.
                  opacity: pageLoading && loadedOnce ? 0.55 : 1, transition: "opacity 150ms",
                }}
              >
                {!loadedOnce && (embedded ? <EmbedCardSkeletons count={3} height={146} /> : Array.from({ length: pageSize }, (_, i) => (
                  <Skeleton key={i} variant="rectangular" height={268} sx={{ borderRadius: "12px" }} />
                )))}

                {loadedOnce && loadError && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={embedded ? [embedEmptySx, { gridColumn: "1 / -1" }] : { gridColumn: "1 / -1", py: 6, textAlign: "center", border: "1.5px dashed", borderColor: "divider", borderRadius: "12px" }}
                  >
                    Could not load colleagues.
                  </Typography>
                )}

                {showCards && total === 0 && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={embedded ? [embedEmptySx, { gridColumn: "1 / -1" }] : { gridColumn: "1 / -1", py: 6, textAlign: "center", border: "1.5px dashed", borderColor: "divider", borderRadius: "12px" }}
                  >
                    {area && debouncedSearch
                      ? `No colleagues in ${area} match that search.`
                      : area
                        ? `No colleagues practise ${area}.`
                        : "No colleagues match that search."}
                  </Typography>
                )}

                {showCards && pageRows.map((c) => {
                  // Until the relay answers, a missing location only means "not here yet".
                  const blank = c.profileReady && !c.location && c.practiceAreas.length === 0;
                  const [firstArea, secondArea] = c.practiceAreas;
                  const shownAreas = secondArea && firstArea.length + secondArea.length <= CHIP_CHAR_BUDGET
                    ? [firstArea, secondArea]
                    : c.practiceAreas.slice(0, 1);
                  const hiddenAreas = c.practiceAreas.length - shownAreas.length;
                  const sentReferral = sentByLawyer.get(c.id);
                  return (
                    <Box
                      component="article"
                      key={c.id}
                      sx={{
                        ...(embedded ? embedCardSx : { bgcolor: "brand.card", border: 1, borderColor: "divider", borderRadius: "12px" }),
                        // Tighter on the phone: at desktop spacing three and a half colleagues filled the screen.
                        p: embedded ? 2 : "20px 16px 16px", minWidth: 0,
                        display: "flex", flexDirection: "column", alignItems: embedded ? "stretch" : "center", textAlign: embedded ? "left" : "center",
                      }}
                    >
                      <Box sx={embedded ? { display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 } : { display: "contents" }}>
                      <Avatar
                        src={c.image}
                        sx={{
                          width: 54, height: 54, fontFamily: SERIF, fontSize: "1.6rem", fontWeight: 600,
                          ...(embedded && { width: 38, height: 38, fontSize: "1rem" }),
                          ...(blank && !embedded
                            ? { bgcolor: "transparent", color: "text.secondary", border: "1.5px dashed", borderColor: "divider" }
                            : { bgcolor: "primary.main", color: "primary.contrastText" }),
                        }}
                      >
                        {c.name.replace(/^Atty\.\s*/, "").charAt(0).toUpperCase()}
                      </Avatar>
                      <Box sx={embedded ? { flex: 1, minWidth: 0 } : { display: "contents" }}>
                      <Typography component="h3" noWrap sx={embedded ? { width: "100%", fontSize: 15, fontWeight: 600 } : { mt: 1.5, width: "100%", fontFamily: SERIF, fontSize: "1.3rem", fontWeight: 600, lineHeight: 1.2 }}>
                        {c.name}
                      </Typography>
                      <Box sx={{ mt: 0.5, height: 20, maxWidth: "100%", display: "flex", alignItems: "center", justifyContent: embedded ? "flex-start" : "center", gap: 0.5, color: "text.secondary" }}>
                        {!c.profileReady ? (
                          <Skeleton variant="text" width={110} />
                        ) : (
                          <>
                            {c.location && <PlaceOutlinedIcon sx={{ fontSize: 15, flexShrink: 0 }} />}
                            <Typography variant="caption" noWrap sx={{ fontSize: "0.8rem", fontStyle: c.location ? "normal" : "italic" }}>
                              {c.location || (blank ? "Profile not filled in yet" : "Location not listed")}
                            </Typography>
                          </>
                        )}
                      </Box>
                      </Box>
                      </Box>
                      <Box sx={{ mt: embedded ? 1 : 1.75, height: 26, maxWidth: "100%", display: embedded && c.practiceAreas.length === 0 ? "none" : "flex", alignItems: "center", justifyContent: embedded ? "flex-start" : "center", gap: 0.75, overflow: "hidden" }}>
                        {shownAreas.map((a) => (
                          <Chip
                            key={a}
                            label={a}
                            size="small"
                            onClick={() => chooseArea(a)}
                            icon={<Box component="span" sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: areaDotColor(theme, a), ml: "8px !important" }} />}
                            sx={{ height: 26, bgcolor: "brand.surface2", fontSize: "0.75rem" }}
                          />
                        ))}
                        {hiddenAreas > 0 && (
                          <Chip label={`+${hiddenAreas}`} size="small" variant="outlined" sx={{ height: 26, fontSize: "0.75rem" }} />
                        )}
                        {c.practiceAreas.length === 0 && (
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.8rem" }}>
                            No practice area listed
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ mt: "auto", pt: embedded ? 1.25 : 2, width: "100%" }}>
                        <Box sx={{ pt: embedded ? 0 : 2, borderTop: embedded ? 0 : 1, borderColor: "divider", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: embedded ? "8px" : "14px" }}>
                          {sentReferral ? (
                            // Server state, so it survives a reload — the old local flag did not, and
                            // claimed "awaiting their response" for something never sent.
                            <StatusPill status={sentReferral.status} tall />
                          ) : (
                            <Button
                              variant={embedded ? "outlined" : "contained"}
                              color={embedded ? "inherit" : "primary"}
                              disableElevation
                              onClick={() => void openReferDialog(c)}
                              sx={{ ...actionButtonSx, ...(embedded && { minHeight: 44, height: 44 }) }}
                            >
                              Refer a matter
                            </Button>
                          )}
                          {sentState[c.id] === "consult" ? (
                            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 0.5, color: "success.main" }}>
                              <CheckIcon fontSize="small" />
                              <Typography variant="caption" sx={{ fontWeight: 600 }}>Consult booked</Typography>
                            </Box>
                          ) : (
                            <Button
                              variant={embedded ? "contained" : "outlined"}
                              disableElevation
                              onClick={() => {
                                bookingFor.current = c.id;
                                sheet.open(`/book/${c.id}`, { lawyer: { id: c.id.toString(), npub: c.npub, name: c.name } });
                              }}
                              sx={{ ...actionButtonSx, ...(embedded && { minHeight: 44, height: 44 }) }}
                            >
                              {embedded ? "Book" : "Book consult"}
                            </Button>
                          )}
                        </Box>
                      </Box>
                    </Box>
                  );
                })}

                {showCards && Array.from({ length: fillerCount }, (_, i) => <Box key={`filler-${i}`} aria-hidden="true" />)}
              </Box>

              {showCards && total > 0 && (
                <Box sx={{ mt: "auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, flexWrap: "wrap", minHeight: 44 }}>
                  <Typography variant="body2" color="text.secondary">
                    {`Showing ${rangeStart}–${rangeEnd} of ${total} ${total === 1 ? "colleague" : "colleagues"}`}
                  </Typography>
                  {isPhone
                    ? <PhonePager page={safePage} pageCount={pageCount} onChange={setPage} />
                    : <Pager page={safePage} pageCount={pageCount} onChange={setPage} ellipsis />}
                </Box>
              )}
            </Box>

            {/* Before the directory on a phone: an unanswered referral is the only part of this
                page that needs an answer, and it must not sit under nine cards. */}
            <Box
              component="section"
              aria-label="Your referrals"
              sx={{ width: { md: 320 }, flexShrink: 0, order: embedded && pendingReceived.length === 0 ? 1 : { xs: -1, md: 0 }, display: "flex", flexDirection: "column", gap: 2.25 }}
            >
              <ToggleButtonGroup
                exclusive
                fullWidth
                value={tab}
                onChange={(_, next: "received" | "sent" | null) => { if (next) setTab(next); }}
                sx={embedded ? { gap: 1 } : {
                  height: 46, p: 0.5, gap: 0.5, boxSizing: "border-box", bgcolor: "brand.surface2",
                  border: 1, borderColor: "divider", borderRadius: "10px",
                }}
              >
                <ToggleButton value="received" sx={embedded ? embedReferralPillSx : referralTabSx}>
                  Received
                  <CountBadge count={pendingReceived.length} attention={pendingReceived.length > 0} />
                </ToggleButton>
                <ToggleButton value="sent" sx={embedded ? embedReferralPillSx : referralTabSx}>
                  Sent
                  <CountBadge count={sent.length} attention={false} />
                </ToggleButton>
              </ToggleButtonGroup>

              {/* On desktop the panel is as tall as the directory and scrolls inside, so a long
                  referral history never stretches the page past the pager. */}
              <Box sx={{ flex: 1, position: "relative", minHeight: { md: 360 } }}>
                <Box
                  sx={{
                    position: { md: "absolute" }, inset: { md: 0 }, overflowY: { md: "auto" },
                    display: "flex", flexDirection: "column",
                    // Inside the app, sections under headings like the phone app's, not a box.
                    ...(!embedded && { bgcolor: "brand.card", border: 1, borderColor: "divider", borderRadius: "12px", p: 2.5 }),
                  }}
                >
                  {tab === "received" ? (
                    <>
                      <Typography component="h2" sx={embedded ? embedSectionSx : panelHeadingSx}>Waiting for your answer</Typography>
                      {pendingReceived.length === 0 && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                          Nothing waiting. When a colleague refers a matter to you, it shows up here.
                        </Typography>
                      )}
                      {pendingReceived.map((r) => (
                        <Box key={r.id} sx={rowRuleSx}>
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
                          <Box sx={{ mt: 1.5, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "14px" }}>
                            <Button
                              variant="contained"
                              disableElevation
                              disabled={actingId === r.id}
                              onClick={() => void respond(r, "accepted")}
                              sx={actionButtonSx}
                            >
                              Accept
                            </Button>
                            <Button
                              variant="outlined"
                              disabled={actingId === r.id}
                              onClick={() => void respond(r, "declined")}
                              sx={actionButtonSx}
                            >
                              Decline
                            </Button>
                          </Box>
                        </Box>
                      ))}
                      {answeredReceived.length > 0 && (
                        <>
                          <Typography
                            component="h3"
                            sx={{ mt: 3, fontSize: "0.75rem", fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "text.secondary" }}
                          >
                            Earlier
                          </Typography>
                          {answeredReceived.map((r) => (
                            <Box key={r.id} sx={{ ...rowRuleSx, mt: 1.25, pt: 1.25, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
                              <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" sx={{ fontWeight: 600 }}>From {lawyerLabel(r.referring_lawyer_npub)}</Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                                  {r.matter_title ?? "Matter no longer available"}
                                </Typography>
                              </Box>
                              <StatusPill status={r.status} label={r.status === "accepted" ? "You accepted" : "You declined"} />
                            </Box>
                          ))}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <Typography component="h2" sx={embedded ? embedSectionSx : panelHeadingSx}>Referrals you sent</Typography>
                      {sent.length === 0 && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                          You haven&apos;t referred a matter yet. Use &quot;Refer a matter&quot; on a colleague&apos;s card.
                        </Typography>
                      )}
                      {sent.map((r) => (
                        <Box key={r.id} sx={{ ...rowRuleSx, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
                          <Box sx={{ minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>To {lawyerLabel(r.referred_to_lawyer_npub)}</Typography>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                              {r.matter_title ?? "Matter no longer available"}
                            </Typography>
                          </Box>
                          <StatusPill status={r.status} />
                        </Box>
                      ))}
                    </>
                  )}

                  <Box sx={{ mt: "auto", pt: 3 }}>
                    <Box sx={embedded ? { borderTop: 1, borderColor: "divider", pt: 2.25 } : { p: "14px 16px", borderRadius: "10px", bgcolor: "brand.surface2" }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                        <InfoOutlinedIcon sx={{ fontSize: 18 }} />
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>How referral fees work</Typography>
                      </Box>
                      {/* Said in both directions, because each side forms the expectation at a
                          different moment: the recipient when accepting, the sender when referring. */}
                      <Typography variant="body2" sx={{ mt: 0.75 }}>
                        {tab === "received"
                          ? "Accepting moves the matter into your caseload and tells the referring lawyer. The client paid them, and the fee is settled between the two of you in chat — nothing is transferred automatically."
                          : "The client's payment stays with you; you and the colleague agree any fee between yourselves in chat. The platform moves nothing and takes no cut on attorney-to-attorney referrals."}
                      </Typography>
                    </Box>
                  </Box>
                </Box>
              </Box>
            </Box>
          </Box>
        </Container>
      </Box>

      {(() => {
        const referForm = (
          <>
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
          </>
        );
        const sendButton = (
          <Button
            variant="contained"
            disabled={!chosenMatter || submitting || myMatters.length === 0}
            onClick={() => void submitReferral()}
            sx={embedded ? { minHeight: 48, width: "100%", textTransform: "none" } : undefined}
          >
            {submitting ? "Sending…" : "Send referral"}
          </Button>
        );
        return embedded ? (
          <Drawer
            anchor="bottom"
            open={referTarget !== null}
            onClose={() => setReferTarget(null)}
            slotProps={{ paper: { role: "dialog", "aria-label": `Refer a matter to ${referTarget?.name ?? ""}`, sx: { maxHeight: "calc(100% - 64px)", borderRadius: "18px 18px 0 0", display: "flex", flexDirection: "column" } } }}
          >
            <Typography component="h2" sx={{ ...panelHeadingSx, px: 2, pt: 2, pb: 1 }}>Refer a matter to {referTarget?.name}</Typography>
            <Box sx={{ flex: 1, overflowY: "auto", px: 2, pb: 2 }}>{referForm}</Box>
            <Box sx={{ flex: "none", p: 2, pb: 3, borderTop: 1, borderColor: "divider" }}>{sendButton}</Box>
          </Drawer>
        ) : (
          <Dialog open={referTarget !== null} onClose={() => setReferTarget(null)} fullWidth maxWidth="sm">
            <DialogTitle>Refer a matter to {referTarget?.name}</DialogTitle>
            <DialogContent>{referForm}</DialogContent>
            <DialogActions>
              <Button onClick={() => setReferTarget(null)}>Cancel</Button>
              {sendButton}
            </DialogActions>
          </Dialog>
        );
      })()}
      {sheet.element}
    </Box>
  );
}
