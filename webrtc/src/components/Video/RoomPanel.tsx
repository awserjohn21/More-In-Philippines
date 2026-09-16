import { useRef, useState } from "react";
import { Box, IconButton, Tab, Tabs, Tooltip, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import ParticipantRoster, { type ParticipantRosterProps } from "./ParticipantRoster";

/** Past this many pixels of downward drag, releasing dismisses the sheet. */
const DISMISS_THRESHOLD_PX = 96;

export type RoomPanelTab = "chat" | "people" | "docs";

interface RoomPanelProps {
  open: boolean;
  activeTab: RoomPanelTab;
  onTabChange: (tab: RoomPanelTab) => void;
  onClose: () => void;
  /** Reopens the panel from the collapsed rail. Without it the rail is not
   *  rendered, and closing hides the panel entirely as before. */
  onOpen?: () => void;
  /** Chat's existing markup, passed through unchanged — the panel owns where it
   *  renders, not how it looks. Restyling chat is sequenced separately. */
  chatContent: React.ReactNode;
  /** Lawyer-only case-document picker. Absent for clients, who have no case
   *  library — the session-documents note below still shows for everyone. */
  docsContent?: React.ReactNode;
  /** Session-scoped documents (create/present/download), always present. */
  sessionDocs?: React.ReactNode;
  roster: ParticipantRosterProps;
  unreadCount?: number;
}

/** Unified Chat / People / Docs side panel for the conference room.
 *
 * Positioning deliberately reuses the existing `.chat-sidebar` fixed-overlay
 * classes from Chat.css rather than becoming an inline flex column: the admin
 * knock-panel and the shell's padding both key off `session-shell--chat-open`,
 * so changing the positioning mechanism is a separate, larger migration. */
export default function RoomPanel({
  open,
  activeTab,
  onTabChange,
  onClose,
  onOpen,
  chatContent,
  docsContent,
  sessionDocs,
  roster,
  unreadCount = 0,
}: RoomPanelProps) {
  // Drag-to-dismiss for the mobile bottom sheet. Touch-only and scoped to the
  // grabber, so it cannot interfere with scrolling inside the panel's content or
  // with the desktop side-drawer (where the grabber is not rendered at all).
  const dragStartY = useRef<number | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  // touchmove fires far more often than the display refreshes — batch it to at
  // most one setState per animation frame instead of one per event.
  const dragFrame = useRef<number | null>(null);
  const latestTouchY = useRef<number | null>(null);

  const cancelDragFrame = () => {
    if (dragFrame.current !== null) {
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = null;
    }
  };

  const endDrag = () => {
    cancelDragFrame();
    if (dragOffset > DISMISS_THRESHOLD_PX) onClose();
    dragStartY.current = null;
    setDragOffset(0);
  };

  return (
    <>
    {/* Collapsed rail — the reference's 30px `PANEL` tab. Closing the panel leaves
        this behind rather than hiding the surface entirely, so there is always a
        visible way back in. Sits under the panel's own z-index so the open panel
        covers it during the slide transition. */}
    {!open && onOpen && (
      <Box
        component="button"
        onClick={onOpen}
        aria-label="Open panel"
        sx={{
          position: "fixed",
          // Same band-2 inset as the panel itself (see .chat-sidebar) — a rail
          // spanning the viewport would cover the header and control bands.
          top: "var(--session-header-h)",
          bottom: "var(--session-controls-h)",
          right: 0,
          width: 30,
          zIndex: 1999,
          // The panel is a bottom sheet below 640px (see Chat.css), so a right-edge
          // rail has nothing to pull open. The control bar's Chat/People buttons are
          // the way back in on phones.
          "@media (max-width: 640px)": { display: "none" },
          border: "none",
          borderLeft: "1px solid",
          borderColor: "divider",
          bgcolor: "background.paper",
          color: "text.secondary",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          p: 0,
          font: "inherit",
          "&:hover": { bgcolor: "brand.surface2", color: "text.primary" },
        }}
      >
        <Typography
          variant="caption"
          sx={{
            writingMode: "vertical-rl",
            transform: "rotate(180deg)",
            letterSpacing: "0.28em",
            fontSize: "0.62rem",
            textTransform: "uppercase",
          }}
        >
          Panel
          {unreadCount > 0 && ` · ${unreadCount > 99 ? "99+" : unreadCount}`}
        </Typography>
      </Box>
    )}

    <Box
      className={`chat-sidebar ${open ? "open" : ""}`}
      sx={{
        bgcolor: "background.paper",
        color: "text.primary",
        display: "flex",
        flexDirection: "column",
        borderLeft: "1px solid",
        borderColor: "divider",
        // Live drag feedback. Only set while actually dragging, because an inline
        // transform overrides the stylesheet's — which is translateX on desktop and
        // translateY on mobile — and clobbering that at rest would break the slide
        // animation in both directions.
        ...(dragOffset > 0 && {
          transform: `translateY(${dragOffset}px)`,
          transition: "none",
        }),
      }}
    >
      {/* Bottom-sheet grabber. Phone-only: on desktop the panel is a side drawer
          and a horizontal handle would read as a stray divider. Presentational —
          the sheet opens and closes from the control bar and the close button;
          real drag-to-dismiss is not wired up. */}
      <Box
        onTouchStart={(e) => { dragStartY.current = e.touches[0].clientY; }}
        onTouchMove={(e) => {
          if (dragStartY.current === null) return;
          latestTouchY.current = e.touches[0].clientY;
          if (dragFrame.current !== null) return;
          dragFrame.current = requestAnimationFrame(() => {
            dragFrame.current = null;
            if (dragStartY.current === null || latestTouchY.current === null) return;
            // Downward only — dragging up must not lift the sheet past its docked edge.
            setDragOffset(Math.max(0, latestTouchY.current - dragStartY.current));
          });
        }}
        onTouchEnd={endDrag}
        onTouchCancel={endDrag}
        sx={{
          display: { xs: "flex", sm: "none" },
          "@media (min-width: 641px)": { display: "none" },
          justifyContent: "center",
          pt: 1,
          pb: 0.5,
          flexShrink: 0,
          // The grab area is deliberately taller than the visible bar so the target
          // clears 44px; touchAction stops the browser scrolling the page instead.
          minHeight: 44,
          alignItems: "center",
          touchAction: "none",
          cursor: "grab",
        }}
      >
        <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "text.disabled", opacity: 0.6 }} />
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", borderBottom: "1px solid", borderColor: "divider", pr: 1 }}>
        <Tabs
          value={activeTab}
          onChange={(_, value: RoomPanelTab) => onTabChange(value)}
          sx={{ flex: 1, minHeight: 44, "& .MuiTab-root": { minHeight: 44, fontSize: "0.75rem", letterSpacing: "0.08em" } }}
        >
          <Tab
            value="chat"
            label={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                CHAT
                {unreadCount > 0 && activeTab !== "chat" && (
                  <Box
                    sx={{
                      minWidth: 18, height: 18, px: 0.5, borderRadius: "9px",
                      bgcolor: "error.main", color: "error.contrastText",
                      fontSize: "0.65rem", fontWeight: 700,
                      display: "flex", alignItems: "center", justifyContent: "center",
                    }}
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </Box>
                )}
              </Box>
            }
          />
          <Tab
            value="people"
            label={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                PEOPLE
                <Typography component="span" variant="caption" color="text.secondary">
                  {roster.participants.length}
                </Typography>
              </Box>
            }
          />
          <Tab value="docs" label="DOCS" />
        </Tabs>
        <Tooltip title="Close panel">
          <IconButton size="small" onClick={onClose} sx={{ color: "text.secondary" }}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>

      {/* Chat stays mounted across tab switches — its Yjs subscription and unread
          bookkeeping live in the component, so unmounting would drop both. */}
      <Box sx={{ flex: 1, minHeight: 0, display: activeTab === "chat" ? "flex" : "none", flexDirection: "column" }}>
        {chatContent}
      </Box>

      {activeTab === "people" && (
        <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          <ParticipantRoster {...roster} />
        </Box>
      )}

      {/* Docs stays mounted for the same reason as chat, and one more: its Yjs connection to
          the room's document list is what keeps that list alive server-side. Unmounting on a
          tab switch dropped the last connection, and the document server holds documents in
          memory only — so switching to Chat and back could return an empty list. */}
      <Box
        sx={{
          flex: 1, minHeight: 0, overflowY: "auto", p: 1.5, gap: 2,
          display: activeTab === "docs" ? "flex" : "none", flexDirection: "column",
        }}
      >
          {docsContent}
          <Box sx={{ borderTop: docsContent ? "1px solid" : "none", borderColor: "divider", pt: docsContent ? 2 : 0 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, display: "block", mb: 1 }}>
              Session documents
            </Typography>
            {sessionDocs}
          </Box>
      </Box>
    </Box>
    </>
  );
}
