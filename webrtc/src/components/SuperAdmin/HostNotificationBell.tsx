// The bell in the Host Dashboard header, listing alerts such as a lawyer's lost-key report with
// their times, and a Mark all as read button. A new alert shows at once. A host would report a
// bell badge that never clears, a new alert that only appears after a reload, or a lost-key
// alert that does not open its report.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge, IconButton, Popover } from "@mui/material";
import NotificationsOutlinedIcon from "@mui/icons-material/NotificationsOutlined";
import {
  fetchNotifications, fetchUnreadCount, markAllNotificationsRead, markNotificationRead, NotificationItem,
} from "../Utils/notificationsApi";
import NotificationList from "../Client/NotificationList";
import { hostNotificationAction } from "../Client/notificationPresentation";
import { LOST_KEYS_PATH } from "./LostKeyReports/lostKeyReportsApi";
import { useActivityRevision } from "../Utils/realtime/useLiveRevision";

/**
 * Notification bell for the Host Dashboard shell (Host and paralegals), on the same
 * `/api/notifications` feed as the client bell. A lost-key report opens its review page.
 */
export default function HostNotificationBell({ color }: { color?: string }) {
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);

  // Read through a ref so opening and closing the menu does not refetch the count.
  const menuOpen = useRef(false);
  useEffect(() => { menuOpen.current = anchor !== null; }, [anchor]);
  const activityRevision = useActivityRevision();
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const count = await fetchUnreadCount();
        if (mounted) setUnread(count);
      } catch (err) {
        console.warn("Could not fetch unread notification count", err);
      }
      if (activityRevision === 0 || !menuOpen.current) return;
      try {
        const list = await fetchNotifications();
        if (mounted) setItems(list);
      } catch (err) {
        console.warn("Could not fetch notifications", err);
      }
    };
    void refresh();
    return () => { mounted = false; };
  }, [activityRevision]);

  const open = async (e: React.MouseEvent<HTMLElement>) => {
    setAnchor(e.currentTarget);
    try {
      setItems(await fetchNotifications());
    } catch (err) {
      console.warn("Could not fetch notifications", err);
    }
  };

  const onMarkAllRead = async () => {
    const markedAt = new Date().toISOString();
    setItems((prev) => prev.map((i) => (i.read_at ? i : { ...i, read_at: markedAt })));
    setUnread(0);
    try {
      await markAllNotificationsRead();
    } catch (err) {
      console.warn("Could not mark all notifications read", err);
      try {
        const [count, list] = await Promise.all([fetchUnreadCount(), fetchNotifications()]);
        setUnread(count);
        setItems(list);
      } catch (resyncErr) {
        console.warn("Could not refresh notifications", resyncErr);
      }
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
        <NotificationList
          width={360}
          items={items}
          onItemClick={onItem}
          onMarkAllRead={onMarkAllRead}
          actionLabel={hostNotificationAction}
        />
      </Popover>
    </>
  );
}
