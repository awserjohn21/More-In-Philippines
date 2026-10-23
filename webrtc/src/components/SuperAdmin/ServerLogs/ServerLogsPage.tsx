// Server Logs: the Host's and paralegals' audit trail of sign-ins, invites, permission changes
// and badges. When it goes wrong they see "Could not load server logs", a filter or search
// that shows nothing, or a count on a pill that doesn't match the rows.
import { useEffect, useRef, useState } from "react";
import {
  Box, Button, Card, Drawer, InputAdornment, Menu, MenuItem, TextField, ToggleButton,
  ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import CheckIcon from "@mui/icons-material/Check";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { shortNpub } from "../../Utils/npubDisplay";
import { HostPageHeader, Pager, PhonePager, StatusPill, type PillTone } from "../hostChrome";

interface AuditLogItem {
  id: number;
  occurred_at: string;
  category: string;
  event_type: string;
  severity: string;
  actor_user_id: number | null;
  actor_npub: string | null;
  actor_role: string | null;
  message: string;
  details: Record<string, unknown> | null;
}

interface AuditLogPage {
  items: AuditLogItem[];
  total: number;
  counts: { category: Record<string, number>; severity: Record<string, number> };
}

// Mirrors audit_logs_category_check (db/dump.sql) -- keep in sync. A category present in
// the DB constraint but absent from this list is simply unfilterable in the UI, not an
// error, which is how `badge` (040) stayed invisible until it was added here. `session`
// (055) and `attachment` (061) came from two branches that each dropped the other's value
// from the CHECK; migration 065 restores the union this list mirrors. `sla` is retained
// despite its worker being deleted, because historical rows still carry it.
const CATEGORY_LABEL: Record<string, string> = {
  auth: "Sign-in",
  account_admin: "Account admin",
  ticket: "Tickets",
  sla: "SLA",
  badge: "Badges",
  session: "Sessions",
  attachment: "Attachments",
  other: "Other",
};

const SEVERITIES = ["debug", "info", "warning", "error", "critical"] as const;

const SEVERITY_TONE: Record<string, PillTone> = {
  debug: "plain",
  info: "info",
  warning: "warning",
  error: "error",
  critical: "error",
};

/** Events people meet often get their own words; anything else falls back to its code. */
const EVENT_LABEL: Record<string, string> = {
  "auth.login_failed": "Failed sign-in",
  "account_admin.invite_created": "Invite created",
  "account_admin.invite_redeemed": "Invite accepted",
  "account_admin.tab_permissions_updated": "Tab permissions changed",
  "account_admin.host_group_roster_republished": "Group roster republished",
  "badge.issued": "Badge issued",
  "badge.reissued": "Badge reissued",
  "badge.requested": "Badge requested",
  "badge.request_approved": "Badge request approved",
  "badge.request_rejected": "Badge request rejected",
  "ticket.github_issue_created": "Issue filed on GitHub",
  "ticket.github_delivery_abandoned": "Issue filing gave up",
};

const eventLabel = (code: string) => {
  if (EVENT_LABEL[code]) return EVENT_LABEL[code];
  const words = (code.split(".").pop() ?? code).replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const categoryLabel = (key: string) => CATEGORY_LABEL[key] ?? key;
const severityLabel = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

type Span = "today" | "7d" | "30d" | "all";
const SPANS: { key: Span; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "all", label: "All time" },
];

/** Computed in the browser so "Today" starts at the viewer's own midnight, not the server's. */
function spanStart(span: Span): string | undefined {
  if (span === "all") return undefined;
  if (span === "today") {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return midnight.toISOString();
  }
  const days = span === "7d" ? 7 : 30;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function SeverityPill({ severity }: { severity: string }) {
  return <StatusPill halves={[{ text: severityLabel(severity), tone: SEVERITY_TONE[severity] ?? "plain" }]} />;
}

/** Everything one entry saved: what the row shows only in part. */
function LogDetails({ item }: { item: AuditLogItem }) {
  const rows: [string, React.ReactNode][] = [
    ["Message", item.message],
    ["Event code", <Box component="span" sx={{ fontFamily: "monospace", fontSize: "0.78rem" }}>{item.event_type}</Box>],
    ["Exact time", new Date(item.occurred_at).toLocaleString()],
    ["Who", [item.actor_role, item.actor_npub].filter(Boolean).join(" · ") || "—"],
  ];
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "150px minmax(0, 1fr)" }, gap: { xs: 0.5, sm: "8px 16px" }, fontSize: "0.82rem" }}>
      {rows.map(([k, v]) => (
        <Box key={k} sx={{ display: "contents" }}>
          <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>{k}</Typography>
          <Typography component="div" sx={{ fontSize: "0.82rem", wordBreak: "break-all" }}>{v}</Typography>
        </Box>
      ))}
      <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>Details</Typography>
      <Box
        component="pre"
        sx={[
          {
            m: 0, p: 1.25, borderRadius: "8px",
            fontFamily: "monospace", fontSize: "0.74rem", whiteSpace: "pre-wrap", wordBreak: "break-all",
          },
          (t) => t.palette.mode === "dark"
            ? { bgcolor: t.palette.brand.thead, color: t.palette.brand.onDark }
            : { bgcolor: t.palette.background.paper, color: t.palette.text.primary, border: `1px solid ${t.palette.divider}` },
        ]}
      >
        {item.details ? JSON.stringify(item.details, null, 2) : "—"}
      </Box>
    </Box>
  );
}

/** Server-paged audit log: plain-word labels, category pills and a severity menu with counts,
 *  search, a date range, and rows that open to everything the entry saved. */
function ServerLogsPage() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [data, setData] = useState<AuditLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<string | null>(null);
  const [severity, setSeverity] = useState<string | null>(null);
  const [span, setSpan] = useState<Span>("7d");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [severityAnchor, setSeverityAnchor] = useState<HTMLElement | null>(null);
  const latestRequest = useRef(0);

  // Only a changed search resets the page; on first load the wait would otherwise fire and
  // send a page picked within 300 ms back to page 1.
  useEffect(() => {
    const next = searchInput.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    const request = ++latestRequest.current;
    const params: Record<string, string | number> = { limit: PAGE_SIZE, offset: page * PAGE_SIZE };
    if (category) params.category = category;
    if (severity) params.severity = severity;
    if (search) params.q = search;
    const from = spanStart(span);
    if (from) params.from = from;
    setLoading(true);
    api
      .get<AuditLogPage>("/api/audit_logs", { params })
      .then((resp) => {
        if (request !== latestRequest.current) return;
        setData(resp.data);
        setOpenId(null);
      })
      .catch((err) => {
        console.error("[ServerLogsPage] failed to load audit logs:", err);
        if (request === latestRequest.current) showAlert("Could not load server logs. Please refresh to try again.", "warning");
      })
      .finally(() => {
        if (request === latestRequest.current) setLoading(false);
      });
  }, [category, severity, search, span, page]);

  const pick = (apply: () => void) => {
    apply();
    setPage(0);
  };

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const categoryCounts = data?.counts.category ?? {};
  const severityCounts = data?.counts.severity ?? {};
  const allCount = Object.values(categoryCounts).reduce((a, b) => a + b, 0);
  const severityAll = Object.values(severityCounts).reduce((a, b) => a + b, 0);
  const shownCategories = Object.keys(CATEGORY_LABEL).filter((k) => (categoryCounts[k] ?? 0) > 0 || k === category);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = items.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = page * PAGE_SIZE + items.length;
  const openItem = items.find((i) => i.id === openId) ?? null;

  const pillSx = (on: boolean) => ({
    textTransform: "none", fontSize: "0.72rem", fontWeight: 500, px: 2, py: 0.65, minHeight: { xs: 44, sm: 36 },
    borderRadius: "40px !important", border: "1px solid !important",
    borderColor: on ? "primary.main" : "divider",
    color: on ? "primary.contrastText" : "text.primary",
    bgcolor: on ? "primary.main" : "background.paper",
    "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText" },
  });

  const pageFooter = (
    <Box
      sx={{
        display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1,
        // Grey text on the light-mode tan is 4.25:1; light footers sit on paper instead.
        px: 2, py: 1.25, borderTop: "1px solid", borderColor: "divider",
        bgcolor: (t) => (t.palette.mode === "dark" ? t.palette.brand.surface2 : t.palette.background.paper),
      }}
    >
      <Typography sx={{ fontSize: "0.66rem", color: "text.secondary" }}>
        {rangeStart}–{rangeEnd} of {total}
      </Typography>
      {isPhone
        ? <PhonePager page={page} pageCount={pageCount} onChange={setPage} />
        : <Pager page={page} pageCount={pageCount} onChange={setPage} ellipsis />}
    </Box>
  );

  const emptyText = "No entries match. Try another category, a longer date range, or clear the search.";

  return (
    <Box>
      <HostPageHeader title="Server logs" eyebrow="Audit trail" />

      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.25, mb: 1.5 }}>
        <TextField
          size="small"
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search npub, role or message"
          sx={{ flex: "1 1 300px", "& .MuiInputBase-root": { height: { xs: 44, sm: 40 } } }}
          slotProps={{
            htmlInput: { "aria-label": "Search the log", maxLength: 100 },
            input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
          }}
        />
        <ToggleButtonGroup
          exclusive
          size="small"
          value={span}
          onChange={(_, next: Span | null) => { if (next) pick(() => setSpan(next)); }}
          aria-label="Date range"
        >
          {SPANS.map((s) => (
            <ToggleButton key={s.key} value={s.key} sx={{ textTransform: "none", px: 1.5, minHeight: { xs: 44, sm: 40 } }}>
              {s.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Button
          variant="outlined"
          color="inherit"
          onClick={(e) => setSeverityAnchor(e.currentTarget)}
          aria-haspopup="menu"
          aria-expanded={!!severityAnchor}
          endIcon={<ExpandMoreIcon />}
          sx={{ textTransform: "none", gap: 1, minHeight: { xs: 44, sm: 40 }, borderColor: "divider" }}
        >
          <Box component="span" sx={{ color: "text.secondary", fontSize: "0.8rem" }}>Severity</Box>
          {severity
            ? <SeverityPill severity={severity} />
            : <StatusPill halves={[{ text: "All severities", tone: "plain" }]} />}
        </Button>
        <Menu anchorEl={severityAnchor} open={!!severityAnchor} onClose={() => setSeverityAnchor(null)}>
          {[null, ...SEVERITIES].map((s) => (
            <MenuItem
              key={s ?? "all"}
              selected={severity === s}
              onClick={() => { setSeverityAnchor(null); pick(() => setSeverity(s)); }}
              sx={{ gap: 1.5, minWidth: 240, minHeight: 40 }}
            >
              {s ? <SeverityPill severity={s} /> : <StatusPill halves={[{ text: "All severities", tone: "plain" }]} />}
              <Box component="span" sx={{ ml: "auto", fontSize: "0.76rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                {s ? (severityCounts[s] ?? 0) : severityAll}
              </Box>
              <Box component="span" sx={{ width: 16, display: "inline-flex" }}>
                {severity === s && <CheckIcon aria-hidden sx={{ fontSize: 16, color: "primary.main" }} />}
              </Box>
            </MenuItem>
          ))}
        </Menu>
      </Box>

      <ToggleButtonGroup
        exclusive
        value={category ?? "all"}
        onChange={(_, next: string | null) => { if (next) pick(() => setCategory(next === "all" ? null : next)); }}
        aria-label="Category"
        sx={{ mb: 2, gap: 1, flexWrap: "wrap" }}
      >
        <ToggleButton value="all" sx={pillSx(category === null)}>
          All&nbsp;<Box component="span" sx={{ fontWeight: 400, opacity: 0.8 }}>({allCount})</Box>
        </ToggleButton>
        {shownCategories.map((key) => (
          <ToggleButton key={key} value={key} sx={pillSx(category === key)}>
            {categoryLabel(key)}&nbsp;<Box component="span" sx={{ fontWeight: 400, opacity: 0.8 }}>({categoryCounts[key] ?? 0})</Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      {isPhone ? (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
          {!loading && items.length === 0 && (
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>{emptyText}</Typography>
          )}
          {items.map((item) => (
            <Card
              key={item.id}
              component="button"
              type="button"
              onClick={() => setOpenId(item.id)}
              sx={{
                font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5,
                minHeight: 64, p: 1.5, border: "1px solid", borderColor: "divider",
              }}
            >
              <Box sx={{ display: "flex", flexDirection: "column", gap: 0.4, minWidth: 0 }}>
                <Typography sx={{ fontSize: "0.92rem" }}>{eventLabel(item.event_type)}</Typography>
                <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
                  {formatWhen(item.occurred_at)} · {item.actor_role ?? categoryLabel(item.category)}
                </Typography>
              </Box>
              <SeverityPill severity={item.severity} />
            </Card>
          ))}
          <Card sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>{pageFooter}</Card>
          <Drawer
            anchor="bottom"
            open={!!openItem}
            onClose={() => setOpenId(null)}
            slotProps={{ paper: { "aria-label": "Log entry", sx: { borderRadius: "16px 16px 0 0", p: 2, pb: 3 } } }}
          >
            {openItem && (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.4rem", fontWeight: 600 }}>
                  {eventLabel(openItem.event_type)}
                </Typography>
                <LogDetails item={openItem} />
                <Button variant="outlined" onClick={() => setOpenId(null)} sx={{ minHeight: 48, textTransform: "none" }}>
                  Close
                </Button>
              </Box>
            )}
          </Drawer>
        </Box>
      ) : (
        <Card sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
          <Box sx={{ overflowX: "auto" }}>
            <Box sx={{ minWidth: 760 }}>
              <Box
                sx={{
                  display: "grid", gridTemplateColumns: COLUMNS, bgcolor: "brand.thead", color: "brand.onDark",
                  fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: 500,
                  "& > span": { px: 2, py: 1.5 },
                }}
              >
                <span>When</span><span>What happened</span><span>Who</span><span>Severity</span><span />
              </Box>
              {!loading && items.length === 0 && (
                <Typography sx={{ px: 2, py: 2.5, fontSize: "0.82rem", color: "text.secondary" }}>{emptyText}</Typography>
              )}
              {items.map((item) => {
                const open = openId === item.id;
                return (
                  <Box key={item.id} sx={{ borderTop: "1px solid", borderColor: "divider" }}>
                    <Box
                      component="button"
                      type="button"
                      onClick={() => setOpenId(open ? null : item.id)}
                      aria-expanded={open}
                      sx={{
                        font: "inherit", color: "inherit", width: "100%", textAlign: "left", cursor: "pointer",
                        display: "grid", gridTemplateColumns: COLUMNS, alignItems: "center", minHeight: 56,
                        p: 0, border: 0,
                        bgcolor: (t) => (open ? (t.palette.mode === "dark" ? t.palette.action.selected : t.palette.background.default) : "transparent"),
                        "&:hover": { bgcolor: "action.hover" },
                        "& > span": { px: 2, minWidth: 0 },
                      }}
                    >
                      <Box component="span" sx={{ fontSize: "0.78rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
                        {formatWhen(item.occurred_at)}
                      </Box>
                      <Box component="span" sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
                        <Box component="span" sx={{ fontSize: "0.86rem" }}>{eventLabel(item.event_type)}</Box>
                        <Box component="span" sx={{ fontSize: "0.72rem", color: "text.secondary" }}>{categoryLabel(item.category)}</Box>
                      </Box>
                      <Box component="span" sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
                        <Box component="span" sx={{ fontSize: "0.82rem" }}>{item.actor_role ?? "—"}</Box>
                        <Box component="span" sx={{ fontSize: "0.72rem", color: "text.secondary", fontFamily: "monospace" }}>
                          {item.actor_npub ? shortNpub(item.actor_npub) : ""}
                        </Box>
                      </Box>
                      <Box component="span"><SeverityPill severity={item.severity} /></Box>
                      <Box component="span" sx={{ display: "flex", justifyContent: "center" }}>
                        <ExpandMoreIcon aria-hidden sx={{ fontSize: 18, color: "text.secondary", transform: open ? "rotate(180deg)" : "none" }} />
                      </Box>
                    </Box>
                    {open && (
                      <Box sx={{ px: 2, py: 2, bgcolor: (t) => (t.palette.mode === "dark" ? t.palette.action.selected : t.palette.background.default) }}>
                        <LogDetails item={item} />
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Box>
          </Box>
          {pageFooter}
        </Card>
      )}
    </Box>
  );
}

const COLUMNS = "170px minmax(0, 1.3fr) minmax(0, 1fr) 120px 44px";

export default ServerLogsPage;
