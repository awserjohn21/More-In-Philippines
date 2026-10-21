import { useCallback, useEffect, useState } from "react";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { SectionRule, SoftChip } from "../hostChrome";

/** `GET /api/host/organization/roster`. `member_count` is what the last publish listed. */
interface HostGroupRosterResponse {
  current_member_count: number;
  last_event_id: string | null;
  last_published_at: string | null;
  member_count: number;
}

const members = (n: number) => `${n} member${n === 1 ? "" : "s"}`;

/**
 * Super-Admin panel for the NIP-51 kind-30000 host-group roster (see
 * `src-rust/src/components/services/nostr_roster.rs`) -- a Host-signed, publicly-readable list
 * of this Host's non-deactivated staff and lawyers (clients excluded), published as discovery/
 * membership metadata for a future MLS-based host-group chat feature (not built yet; this
 * panel only covers the roster). Membership is derived automatically from Postgres -- there is
 * nothing to add/remove here. Republishing also happens automatically on lawyer approval,
 * paralegal invite redemption, and deactivation/reactivation -- the "Republish to Nostr"
 * button here is a manual backfill/force-refresh, not the primary mechanism.
 */
function HostGroupRosterPanel() {
  const [data, setData] = useState<HostGroupRosterResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const fetchRoster = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.get<HostGroupRosterResponse>("/api/host/organization/roster");
      setData(resp.data);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRoster(); }, [fetchRoster]);

  const republish = useCallback(async () => {
    setPublishing(true);
    try {
      await api.post("/api/host/organization/roster/republish");
      showAlert("Host group roster republished to Nostr", "success");
      fetchRoster();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setPublishing(false);
    }
  }, [fetchRoster]);

  return (
    <Box sx={{ maxWidth: 1180, mt: 4 }}>
      <SectionRule label="Host Group Roster" />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        This Host's non-deactivated staff and lawyers (clients are not members), published as a
        Nostr NIP-51 kind-30000 Follow Set signed by the Host operator key. Republishing happens
        automatically on lawyer approval, paralegal invite redemption, and deactivation/
        reactivation -- use Republish below only to force a manual refresh.
      </Typography>

      {loading && <CircularProgress size={20} />}

      {!loading && data && (
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <SoftChip label={members(data.current_member_count)} tone="sage" />
            {data.last_published_at ? (
              <Typography variant="body2" color="text.secondary">
                Last published {new Date(data.last_published_at).toLocaleString()}
                {data.last_event_id && ` (event ${data.last_event_id.slice(0, 12)}…)`}
                {data.member_count !== data.current_member_count &&
                  ` · ${members(data.member_count)} at that publish`}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">Never published.</Typography>
            )}
          </Stack>

          <Box>
            <Button
              variant="contained"
              onClick={republish}
              disabled={publishing}
              sx={{ textTransform: "uppercase", fontSize: "0.72rem", letterSpacing: "0.06em" }}
            >
              {publishing ? "Publishing…" : "Republish to Nostr"}
            </Button>
          </Box>
        </Stack>
      )}
    </Box>
  );
}

export default HostGroupRosterPanel;
