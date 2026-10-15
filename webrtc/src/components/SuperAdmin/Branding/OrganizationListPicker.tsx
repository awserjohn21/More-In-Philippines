import { useEffect, useState } from "react";
import { Alert, Avatar, Box, Button, Card, Checkbox, CircularProgress, IconButton, Stack, Typography } from "@mui/material";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import { SimplePool } from "nostr-tools";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import {
  ORG_ENTRY_KIND, newestPerSlug, safeHttpUrl, slugOfCoord, withTimeout,
  type OrgDirectoryInfo, type OrgEntry,
} from "../../Landing/orgDirectory";

const DISCOVER_WAIT_MS = 6000;
const MAX_LISTED = 50;

/** Host-only picker for which maintainer-published organizations appear on the landing page. */
export default function OrganizationListPicker() {
  const [info, setInfo] = useState<OrgDirectoryInfo | null>(null);
  const [entries, setEntries] = useState<Map<string, OrgEntry>>(new Map());
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let pool: SimplePool | null = null;
    let relays: string[] = [];
    (async () => {
      try {
        const { data } = await api.get<OrgDirectoryInfo>("/api/org_directory");
        if (cancelled) return;
        setInfo(data);
        setSelected(data.listed ?? []);
        if (!data.maintainer_pubkey || !data.host_pubkey) return;
        relays = data.relays ?? [];
        pool = new SimplePool();
        const events = await withTimeout(
          pool.querySync(relays, { kinds: [ORG_ENTRY_KIND], authors: [data.maintainer_pubkey] }, { maxWait: DISCOVER_WAIT_MS }),
          DISCOVER_WAIT_MS,
          [],
        );
        if (!cancelled) setEntries(newestPerSlug(events, data.maintainer_pubkey));
      } catch (err) {
        if (!cancelled) setError(extractApiError(err));
      } finally {
        pool?.close(relays);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}><CircularProgress size={28} /></Box>;
  }

  const heading = <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Organizations on your landing page</Typography>;

  if (!info || !info.maintainer_pubkey || !info.host_pubkey) {
    return (
      <Box>
        {heading}
        {error
          ? <Alert severity="error">{error}</Alert>
          : <Alert severity="info">Organization listing isn't configured on this server.</Alert>}
      </Box>
    );
  }

  const maintainer = info.maintainer_pubkey;
  const coordOf = (e: OrgEntry) => e.coord;
  const unselected = [...entries.values()].filter((e) => !selected.includes(coordOf(e)));
  const rows: { coord: string; entry?: OrgEntry }[] = [
    ...selected.map((coord) => ({ coord, entry: entries.get(slugOfCoord(coord, maintainer) ?? "") })),
    ...unselected.map((entry) => ({ coord: entry.coord, entry })),
  ];

  const toggle = (coord: string) => {
    setSelected((prev) => {
      if (prev.includes(coord)) return prev.filter((c) => c !== coord);
      return prev.length >= MAX_LISTED ? prev : [...prev, coord];
    });
  };
  const move = (coord: string, dir: -1 | 1) => {
    setSelected((prev) => {
      const i = prev.indexOf(coord);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await api.put<{ listed: string[] }>("/api/superadmin/org_directory/list", { listed: selected });
      setSelected(data.listed ?? selected);
      showAlert("Organization list saved.", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      {heading}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
        Tick the organizations to show, and order them with the arrows. Visitors see them in this order.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      {rows.length === 0 ? (
        <Alert severity="info">No organization entries were found on the relays yet.</Alert>
      ) : (
        <Stack spacing={1} component="ul" aria-label="Organizations" sx={{ listStyle: "none", p: 0, m: 0 }}>
          {rows.map(({ coord, entry }) => {
            const idx = selected.indexOf(coord);
            const on = idx >= 0;
            const name = entry?.name ?? slugOfCoord(coord, maintainer) ?? coord;
            const url = safeHttpUrl(entry?.url);
            return (
              <Card key={coord} component="li" variant="outlined" sx={{ display: "flex", alignItems: "center", gap: 1, p: 0.75, minWidth: 0 }}>
                <Checkbox
                  checked={on}
                  onChange={() => toggle(coord)}
                  slotProps={{ input: { "aria-label": `List ${name}` } }}
                  sx={{ p: 1.25 }}
                />
                <Avatar src={entry?.picture || undefined} alt="" sx={{ width: 36, height: 36 }}>
                  {name.charAt(0).toUpperCase()}
                </Avatar>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{name}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
                    {entry ? url ?? "No website" : "Not found on the relays"}
                  </Typography>
                </Box>
                {on && (
                  <Box sx={{ display: "flex", flexShrink: 0 }}>
                    <IconButton aria-label={`Move ${name} up`} onClick={() => move(coord, -1)} disabled={idx === 0} sx={{ width: 44, height: 44 }}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton aria-label={`Move ${name} down`} onClick={() => move(coord, 1)} disabled={idx === selected.length - 1} sx={{ width: 44, height: 44 }}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                  </Box>
                )}
              </Card>
            );
          })}
        </Stack>
      )}
      <Button variant="contained" onClick={save} disabled={saving} sx={{ mt: 1.5, minHeight: 44 }}>
        {saving ? "Saving…" : "Save list"}
      </Button>
    </Box>
  );
}
