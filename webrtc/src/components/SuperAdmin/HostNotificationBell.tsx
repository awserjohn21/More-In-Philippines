import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge, Box, IconButton, List, ListItemButton, Popover, Typography } from "@mui/material";
import NotificationsOutlinedIcon from "@mui/icons-material/NotificationsOutlined";
import {
  fetchNotifications, fetchUnreadCount, markNotificationRead, NotificationItem,
} from "../Utils/notificationsApi";
import NotificationBody from "../Client/NotificationBody";
import { LOST_KEYS_PATH } from "./LostKeyReports/lostKeyReportsApi";

const POLL_MS = 30000;

/**
 * Notification bell for the Host Dashboard shell (Host and paralegals), on the same
 * `/api/notifications` feed as the client bell. A lost-key report opens its review page.
 */
export default function HostNotificationBell({ color }: { color?: string }) {
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);

  useEffect(() => {
    let mounted = true;
    const poll = async () => {
      try {
        const count = await fetchUnreadCount();
        if (mounted) setUnread(count);
      } catch (err) {
        console.warn("Could not fetch unread notification count", err);
      }
    };
    void poll();
    const interval = setInterval(poll, POLL_MS);
    return () => { mounted = false; clearInterval(interval); };
  }, []);

  const open = async (e: React.MouseEvent<HTMLElement>) => {
    setAnchor(e.currentTarget);
    try {
      setItems(await fetchNotifications());
    } catch (err) {
      console.warn("Could not fetch notifications", err);
    }
  };

  const onItem = async (n: NotificationItem) => {
    if (!n.read_at) {
      setItems((prev) => prev.map((i) => (i.id === n.id ? { ...i, read_at: new Date().toISOString() } : i)));
      setUnread((prev) => Math.max(0, prev - 1));
      try {
        await markNotificationRead(n.id);
      } catch (err) {
        console.warn("Could not mark notification read", err);
      }
    }
    if (n.notif_type === "lost_key_reported" && n.reference_id != null) {
      setAnchor(null);
      navigate(`${LOST_KEYS_PATH}/${n.reference_id}`);
    }
  };

  return (
    <>
      <IconButton
        size="small"
        onClick={open}
        aria-label="Notifications"
        sx={{ color: color ?? "inherit" }}
      >
        <Badge badgeContent={unread > 0 ? unread : null} color="primary">
          <NotificationsOutlinedIcon sx={{ fontSize: 20 }} />
        </Badge>
      </IconButton>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        <Box sx={{ width: 360, maxWidth: "100vw", maxHeight: 420, overflowY: "auto", overflowX: "hidden" }}>
          <Box sx={{ px: 2, py: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 500 }}>Activity</Typography>
          </Box>
          {items.length === 0 ? (
            <Box sx={{ p: 4, textAlign: "center" }}>
              <Typography variant="caption" color="text.secondary">No activity yet.</Typography>
            </Box>
          ) : (
            <List disablePadding>
              {items.map((n) => (
                <ListItemButton
                  key={n.id}
                  onClick={() => onItem(n)}
                  sx={{
                    px: 2, py: 1.25, alignItems: "flex-start",
                    borderBottom: "1px solid", borderColor: "divider",
                    bgcolor: n.read_at ? "transparent" : "action.hover",
                  }}
                >
                  <Box sx={{ width: "100%", minWidth: 0 }}>
                    <Typography
                      variant="body2"
                      sx={{ fontWeight: n.read_at ? 600 : 700, overflowWrap: "anywhere" }}
                    >
                      {n.title}
                    </Typography>
                    <NotificationBody n={n} />
                  </Box>
                </ListItemButton>
              ))}
            </List>
          )}
        </Box>
      </Popover>
    </>
  );
}
