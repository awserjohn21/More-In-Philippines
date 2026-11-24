// Lets a lawyer make one link that brings anyone into their video room without an account, copy it,
// see how many guests are in the room through it, and cancel it. It fails as "Couldn't create the
// link" or a link that will not copy. This runs when a lawyer presses Guest link on their dashboard.

import { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Radio, RadioGroup, TextField, Typography,
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import api, { extractApiError } from "../Utils/apiClient";

const LIFETIMES: [number, string][] = [
  [1, "1 hour"],
  [24, "24 hours"],
  [168, "7 days"],
];

interface OpenLink {
  id: number;
  created_at: string;
  expires_at: string;
  guests_inside: number;
}

export default function GuestLinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [hours, setHours] = useState(24);
  const [created, setCreated] = useState<string | null>(null);
  const [links, setLinks] = useState<OpenLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    try {
      const { data } = await api.get<{ links: OpenLink[] }>("/api/guest_links");
      setLinks(data.links);
    } catch (err) {
      setError(extractApiError(err));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCreated(null);
    setError(null);
    void loadLinks();
  }, [open, loadLinks]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<{ path: string }>("/api/guest_links", { expires_in_hours: hours });
      // The page's own origin is the portal the guest must open; the token is shown only now.
      setCreated(`${window.location.origin}${data.path}`);
      void loadLinks();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: number) => {
    try {
      await api.delete(`/api/guest_links/${id}`);
      void loadLinks();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Guest link to your room</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Send this link to anyone you want to meet. Each person knocks and you let them in. Up to 5
          people fit in the room, you included. The link stops working when it expires, when you cancel
          it, or when you end the meeting.
        </Typography>
        {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

        {created ? (
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", mb: 2 }}>
            <TextField value={created} fullWidth size="small" slotProps={{ input: { readOnly: true } }} />
            <Button
              variant="contained"
              startIcon={<ContentCopyIcon />}
              onClick={() => navigator.clipboard.writeText(created)}
              sx={{ textTransform: "none", flexShrink: 0 }}
            >
              Copy link
            </Button>
          </Box>
        ) : (
          <>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>New guests can use it for</Typography>
            <RadioGroup row value={String(hours)} onChange={(e) => setHours(Number(e.target.value))} sx={{ mb: 1 }}>
              {LIFETIMES.map(([h, label]) => (
                <FormControlLabel key={h} value={String(h)} control={<Radio />} label={label} />
              ))}
            </RadioGroup>
          </>
        )}

        {links.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Open links</Typography>
            <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
              {links.map((l) => (
                <Box component="li" key={l.id} sx={{
                  display: "flex", alignItems: "center", gap: 1, py: 1, borderTop: "1px solid", borderColor: "divider",
                }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2">
                      {l.guests_inside === 0
                        ? "No one has used it yet"
                        : `${l.guests_inside} ${l.guests_inside === 1 ? "guest" : "guests"} in the room`}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Made {new Date(l.created_at).toLocaleString()}
                    </Typography>
                  </Box>
                  <Button size="small" color="error" onClick={() => cancel(l.id)} sx={{ textTransform: "none" }}>
                    Cancel link
                  </Button>
                </Box>
              ))}
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ textTransform: "none" }}>Close</Button>
        {!created && (
          <Button variant="contained" onClick={create} disabled={busy} sx={{ textTransform: "none" }}>
            {busy ? "Creating…" : "Create link"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
