// The New message picker that lists approved lawyers to start a chat with, searchable by name or
// practice area. This runs when a client or lawyer presses New on their Messages page. When it
// fails they see "Couldn't load lawyers", an empty list, or an error after choosing someone.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Avatar, Box, Button, ButtonBase, CircularProgress, Dialog, IconButton,
  InputAdornment, Skeleton, Stack, TextField, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import SearchIcon from "@mui/icons-material/Search";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlined";
import api from "../Utils/apiClient";
import { convertToHex, fetchMetadataMany, resolveDisplayName } from "../Utils/NostrUtilsGlobal";
import { directoryLawyerName, legalNameOf, shortNpub } from "../Utils/npubDisplay";
import VerifiedBadge from "../Utils/VerifiedBadge";
import { chatEncryptionLabel } from "../Utils/chatEncryptionLabel";
import { useProductName } from "../States/BrandingState";
import { CHAT_TRANSPORT } from "../../config/api";

interface LawyerApiRow {
  id: number;
  npub: string;
  specialization?: string[] | null;
  has_badge?: boolean;
  nostr_display_name?: string | null;
  verified_name?: string | null;
}

interface LawyerOption {
  npub: string;
  name: string;
  /** False while `name` is only the shortened key. */
  named: boolean;
  /** Set when the directory has a legal name: a relay profile name never replaces it. */
  legalName?: string;
  picture: string | null;
  areas: string[];
  hasBadge: boolean;
}

const AVATAR = 44;
const MAX_AREAS = 2;

function toOption(l: LawyerApiRow): LawyerOption {
  const name = directoryLawyerName(l);
  return {
    npub: l.npub,
    name,
    named: name !== shortNpub(l.npub),
    legalName: legalNameOf(l),
    picture: null,
    areas: l.specialization ?? [],
    hasBadge: !!l.has_badge,
  };
}

const namedFirst = (a: LawyerOption, b: LawyerOption) =>
  Number(b.named) - Number(a.named) || (a.named && b.named ? a.name.localeCompare(b.name) : 0);

function areasLine(areas: string[]): string {
  const more = areas.length - MAX_AREAS;
  return [...areas.slice(0, MAX_AREAS), ...(more > 0 ? [`+${more}`] : [])].join(" · ");
}

function LawyerRow({ lawyer, busy, disabled, onPick }: {
  lawyer: LawyerOption;
  busy: boolean;
  disabled: boolean;
  onPick: (npub: string) => void;
}) {
  const productName = useProductName();
  return (
    <ButtonBase
      focusRipple
      disabled={disabled}
      onClick={() => onPick(lawyer.npub)}
      sx={{
        width: "100%", justifyContent: "flex-start", gap: 1.5, textAlign: "left",
        px: 1.5, py: 1.25, borderRadius: 2,
        border: "1px solid", borderColor: "divider", bgcolor: "brand.card",
        opacity: disabled && !busy ? 0.5 : 1,
        transition: "border-color 160ms ease, box-shadow 160ms ease",
        "&:hover, &.Mui-focusVisible": { borderColor: "primary.main", boxShadow: 2 },
        "@media (prefers-reduced-motion: reduce)": { transition: "none" },
      }}
    >
      <VerifiedBadge verified avatarSize={AVATAR}>
        <Avatar
          src={lawyer.picture ?? undefined}
          alt=""
          sx={{ width: AVATAR, height: AVATAR, bgcolor: "brand.band", color: "primary.main", fontWeight: 600 }}
        >
          {lawyer.named ? lawyer.name.charAt(0).toUpperCase() : <PersonOutlineIcon />}
        </Avatar>
      </VerifiedBadge>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", minWidth: 0 }}>
          <Typography
            noWrap
            sx={{
              fontSize: "0.95rem",
              fontWeight: lawyer.named ? 700 : 500,
              color: lawyer.named ? "text.primary" : "text.secondary",
            }}
          >
            {lawyer.name}
          </Typography>
          {lawyer.hasBadge && (
            <Box component="img" src="/badges/badge.svg" alt={`Certified by ${productName}`} sx={{ width: 18, height: 18, flexShrink: 0 }} />
          )}
        </Stack>
        {lawyer.areas.length > 0 && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block" }}>
            {areasLine(lawyer.areas)}
          </Typography>
        )}
      </Box>
      {busy
        ? <CircularProgress size={18} sx={{ flexShrink: 0 }} />
        : <ChevronRightIcon sx={{ color: "text.disabled", flexShrink: 0 }} />}
    </ButtonBase>
  );
}

/**
 * The "New message → Choose a lawyer" picker on the client's and the lawyer's Messages pages.
 * Lists every approved lawyer with their photo, practice areas and badge, searchable by name or
 * practice area; picking one calls `onPick`, which opens or creates the chat. `startError` is
 * shown here because the picker stays open when opening the chat fails. `excludeNpub` keeps a
 * lawyer out of their own list.
 */
export default function NewMessageDialog({ open, onClose, onPick, startingNpub, startError, excludeNpub }: {
  open: boolean;
  onClose: () => void;
  onPick: (npub: string) => void;
  startingNpub: string | null;
  startError: string | null;
  excludeNpub?: string | null;
}) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [phase, setPhase] = useState<"loading" | "error" | "ready">("loading");
  const [query, setQuery] = useState("");
  const loadedRef = useRef(false);

  const loadLawyers = useCallback(async () => {
    setPhase("loading");
    try {
      const { data } = await api.get<LawyerApiRow[]>("/db_api/lawyers");
      const rows = (data ?? []).filter((l) => l.npub);
      // Sorted once, here: names that arrive from Nostr below fill in without reordering, so a
      // row never moves out from under the pointer.
      setLawyers(rows.map(toOption).sort(namedFirst));
      setPhase("ready");
      loadedRef.current = rows.length > 0;

      // One batched lookup: a request per lawyer is refused by public relays.
      const hexByNpub = new Map<string, string>();
      for (const l of rows) {
        const hex = convertToHex(l.npub);
        if (hex) hexByNpub.set(l.npub, hex);
      }
      const profiles = await fetchMetadataMany([...hexByNpub.values()]).catch(() => null);
      if (!profiles) return;
      setLawyers((prev) =>
        prev.map((o) => {
          const meta = profiles.get(hexByNpub.get(o.npub) ?? "");
          if (!meta) return o;
          const name = resolveDisplayName(meta);
          return {
            ...o,
            name: o.legalName ? o.name : name ?? o.name,
            named: o.named || !!name,
            picture: meta.picture?.trim() || o.picture,
          };
        }),
      );
    } catch {
      setPhase("error");
    }
  }, []);

  // Refetched on every open until a non-empty roster arrives, so a lawyer approved while the
  // client was on this page still appears; a failed load is retried on the next open too.
  useEffect(() => {
    if (open && !loadedRef.current) void loadLawyers();
  }, [open, loadLawyers]);

  const needle = query.trim().toLowerCase();
  const others = useMemo(() => lawyers.filter((l) => l.npub !== excludeNpub), [lawyers, excludeNpub]);
  const visible = useMemo(
    () => needle
      ? others.filter((l) => l.name.toLowerCase().includes(needle) || l.areas.some((a) => a.toLowerCase().includes(needle)))
      : others,
    [others, needle],
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen={fullScreen}
      maxWidth="xs"
      fullWidth
      aria-labelledby="new-message-title"
      slotProps={{
        paper: {
          sx: {
            borderRadius: fullScreen ? 0 : 2,
            // Fixed, so the dialog doesn't shrink and grow with every keystroke in the search.
            height: fullScreen ? undefined : "min(640px, 85vh)",
            display: "flex",
            flexDirection: "column",
          },
        },
        transition: { onExited: () => setQuery("") },
      }}
    >
      <Box sx={{ px: 3, pt: 2.5, pb: 2, borderBottom: "1px solid", borderColor: "divider" }}>
        <Stack direction="row" sx={{ alignItems: "flex-start" }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="overline" color="primary.main" sx={{ display: "block", lineHeight: 1.6 }}>
              New message
            </Typography>
            <Typography id="new-message-title" variant="h6" component="h2" sx={{ fontWeight: 600 }}>
              Choose a lawyer
            </Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} edge="end" sx={{ mt: -0.5 }}>
            <CloseIcon />
          </IconButton>
        </Stack>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mt: 0.5, color: "text.secondary" }}>
          <LockOutlinedIcon sx={{ fontSize: 14 }} />
          <Typography variant="caption">{chatEncryptionLabel(CHAT_TRANSPORT).caption}</Typography>
        </Stack>
        <TextField
          autoFocus
          fullWidth
          size="small"
          placeholder="Search by name or practice area"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          sx={{ mt: 2 }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            },
            htmlInput: { "aria-label": "Search lawyers" },
          }}
        />
      </Box>

      {startError && (
        <Alert severity="error" sx={{ mx: 3, mt: 2 }}>
          {startError}
        </Alert>
      )}

      <Box
        sx={{
          flex: 1,
          overflowY: "auto",
          px: 3,
          py: 2,
          // Ends above the rounded bottom corners, so a full list scrolls inside the dialog
          // instead of running into its edge.
          ...(fullScreen ? {} : { mb: 2, borderBottom: "1px solid", borderColor: "divider" }),
        }}
      >
        {phase === "loading" && (
          <Stack spacing={1} aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <Box key={i} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1.5, py: 1.25 }}>
                <Skeleton variant="circular" width={AVATAR} height={AVATAR} />
                <Box sx={{ flex: 1 }}>
                  <Skeleton variant="text" width="55%" height={20} />
                  <Skeleton variant="text" width="35%" height={14} />
                </Box>
              </Box>
            ))}
          </Stack>
        )}

        {phase === "error" && (
          <Alert
            severity="error"
            action={
              <Button size="small" color="error" onClick={() => void loadLawyers()}>
                Retry
              </Button>
            }
          >
            Couldn't load lawyers. Check your connection and try again.
          </Alert>
        )}

        {phase === "ready" && others.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
            No lawyers are available to message right now.
          </Typography>
        )}

        {phase === "ready" && others.length > 0 && visible.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: "center", wordBreak: "break-word" }}>
            No lawyers match "{query.trim()}".
          </Typography>
        )}

        {phase === "ready" && visible.length > 0 && (
          <Stack component="ul" spacing={1} sx={{ listStyle: "none", m: 0, p: 0 }}>
            {visible.map((l) => (
              <li key={l.npub}>
                <LawyerRow
                  lawyer={l}
                  busy={startingNpub === l.npub}
                  disabled={startingNpub !== null}
                  onPick={onPick}
                />
              </li>
            ))}
          </Stack>
        )}
      </Box>
    </Dialog>
  );
}
