// The pieces of a lawyer's booking page: the "Needs your decision" rows, the booking card, and the
// quiet rows under it (client, payment, move it), drawn like Dashboard and a client's file.
//
// This runs when a lawyer opens a booking or a reschedule notification. A client shown by a bare
// key, a row that does nothing when tapped, or a request missing its Accept and Decline buttons
// means one of these pieces was given the wrong booking.

import type { ReactNode } from "react";
import { Avatar, Box, ButtonBase, Chip, Typography } from "@mui/material";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import PersonOutlinedIcon from "@mui/icons-material/PersonOutlined";
import { InitialsAvatar } from "../../Utils/LawyerPrimitives";
import { formatTimeRange } from "../../Client/consultationCardTime";
import SlotMove from "../SlotMove";
import { SESSION_PILL_SX, SessionDate } from "../sessionDate";
import { slotWhen, type RescheduleRequest } from "../dashboardRequests";
import RescheduleActionButtons from "./RescheduleActionButtons";
import BookingActionButtons from "./BookingActionButtons";

const SERIF = '"Cormorant Garamond", Georgia, serif';
const monthDayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const wasFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Typography
      variant="caption"
      color="text.secondary"
      sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 700, mb: 1.25 }}
    >
      {children}
    </Typography>
  );
}

export function ClientAvatar({ name, named, size }: { name: string; named: boolean; size: number }) {
  return named ? (
    <InitialsAvatar name={name} size={size} />
  ) : (
    <Avatar sx={{ width: size, height: size, bgcolor: "action.hover", color: "text.secondary" }}>
      <PersonOutlinedIcon fontSize="small" />
    </Avatar>
  );
}

export interface DecisionRowProps {
  kind: "reschedule" | "booking";
  clientName: string;
  named: boolean;
  bookingId: number;
  startTime: string;
  endTime: string;
  request?: RescheduleRequest;
  reason: string | null;
  embedded: boolean;
  onActed: () => void | Promise<void>;
}

/** One request waiting on the lawyer, laid out like a row of Dashboard's "Needs your decision". */
export function DecisionRow({ kind, clientName, named, bookingId, startTime, endTime, request, reason, embedded, onActed }: DecisionRowProps) {
  const when = slotWhen(startTime, endTime, new Date());
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 16px", px: 2.25, py: 1.75, "& + &": { borderTop: "1px solid", borderColor: "divider" } }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flex: "1 1 220px", minWidth: 0 }}>
        <ClientAvatar name={clientName} named={named} size={40} />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{clientName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {kind === "reschedule" ? "Reschedule request" : "Booking request"}
          </Typography>
        </Box>
      </Box>
      <Box sx={{ flex: "0 0 auto", minWidth: 0 }}>
        {kind === "reschedule" && request ? (
          <SlotMove
            from={{ start: request.current_start_time, end: request.current_end_time }}
            to={{ start: request.requested_start_time, end: request.requested_end_time }}
          />
        ) : (
          <>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{when.day}</Typography>
            <Typography variant="body2" color="text.secondary">{when.time}</Typography>
          </>
        )}
      </Box>
      <Box sx={{ display: "flex", flex: { xs: "1 1 100%", md: "0 0 auto" } }}>
        {kind === "reschedule" && request ? (
          <RescheduleActionButtons requestId={request.id} quiet stretch={embedded} onActed={onActed} />
        ) : (
          <BookingActionButtons bookingId={bookingId} showProofHint={false} stretch={embedded} onActed={onActed} />
        )}
      </Box>
      {reason && (
        <Typography
          sx={{ flex: "1 1 100%", fontFamily: SERIF, fontStyle: "italic", fontSize: "1.05rem", lineHeight: 1.3, color: "text.secondary", overflowWrap: "anywhere" }}
        >
          “{reason}”
        </Typography>
      )}
    </Box>
  );
}

export interface BookingHeaderProps {
  startTime: string;
  endTime: string;
  status: string;
  confirmed: boolean;
  /** The time the client asked to move to, while that request waits. */
  movingTo?: string;
  /** The time it had before it moved, once an answer has moved it. */
  wasStart?: string | null;
  reason: string | null;
}

/** The top of the booking card: date tile, "Consultation", its time, and where it stands. */
export function BookingHeader({ startTime, endTime, status, confirmed, movingTo, wasStart, reason }: BookingHeaderProps) {
  const start = new Date(startTime);
  const minutes = Math.round((new Date(endTime).getTime() - start.getTime()) / 60_000);
  const times = minutes > 0 ? formatTimeRange(start, minutes) : clock(start);
  const ended = new Date(endTime).getTime() <= Date.now();
  const standing =
    status !== "booked"
      ? { label: status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " "), sx: { bgcolor: "action.selected", color: "text.secondary" } }
      : movingTo
        ? { label: "Reschedule requested", sx: { bgcolor: "warning.light", color: "warning.main" } }
        : !confirmed
          ? { label: "Awaiting your confirmation", sx: { bgcolor: "warning.light", color: "warning.main" } }
          : ended
            ? { label: "Completed", sx: { bgcolor: "action.selected", color: "text.secondary" } }
            : { label: "Upcoming", sx: { bgcolor: "success.light", color: "success.main" } };
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 2.25, px: 2.25, py: 2 }}>
      <SessionDate start={start} now={Date.now()} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600 }}>Consultation</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          <Box component="span" sx={{ color: "text.primary", fontWeight: 500 }}>{times}</Box>
          {" · Virtual Room"}
        </Typography>
        <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1.25, mt: 0.75 }}>
          <Chip size="small" label={standing.label} sx={{ fontWeight: 600, ...standing.sx }} />
          {movingTo && (
            <Box component="span" sx={SESSION_PILL_SX}>
              <AccessTimeIcon sx={{ fontSize: 13 }} />
              Moving to {monthDayFmt.format(new Date(movingTo))}
            </Box>
          )}
          {wasStart && (
            <Box component="span" sx={{ ...SESSION_PILL_SX, textDecoration: "line-through" }}>
              Was {wasFmt.format(new Date(wasStart))} · {clock(new Date(wasStart))}
            </Box>
          )}
        </Box>
        {reason && (
          <Typography sx={{ mt: 1, fontFamily: SERIF, fontStyle: "italic", fontSize: "1.05rem", lineHeight: 1.3, color: "text.secondary", overflowWrap: "anywhere" }}>
            “{reason}”
          </Typography>
        )}
      </Box>
    </Box>
  );
}

/** The round icon that stands in for an avatar on rows that have none. */
export function RowIcon({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ width: 36, height: 36, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "action.hover", color: "text.secondary", "& svg": { fontSize: 18 } }}>
      {children}
    </Box>
  );
}

export interface DetailRowProps {
  lead: ReactNode;
  title: ReactNode;
  caption?: ReactNode;
  monoCaption?: boolean;
  /** Quiet words at the right edge, like "Open file". Rows with neither this nor an action do nothing. */
  trailing?: string;
  chevron?: "right" | "down";
  open?: boolean;
  href?: string;
  onClick?: () => void;
}

/**
 * One row under the booking: a lead column as wide as the date tile so every value starts on the
 * same edge, the value with a small grey caption, and quiet text with a chevron when it can be opened.
 */
export function DetailRow({ lead, title, caption, monoCaption, trailing, chevron = "right", open, href, onClick }: DetailRowProps) {
  const interactive = !!onClick || !!href;
  const body = (
    <>
      <Box sx={{ width: 52, flexShrink: 0, display: "flex", justifyContent: "center" }}>{lead}</Box>
      <Box sx={{ flex: 1, minWidth: 0, textAlign: "left" }}>
        <Typography component="span" sx={{ display: "block", fontSize: 14, fontWeight: 500, overflowWrap: "anywhere" }}>{title}</Typography>
        {caption && (
          <Typography
            component="span"
            sx={{ display: "block", mt: 0.25, fontSize: 12, color: "text.secondary", ...(monoCaption && { fontFamily: '"DM Mono", ui-monospace, monospace' }) }}
          >
            {caption}
          </Typography>
        )}
      </Box>
      {interactive && trailing && (
        <Box
          component="span"
          className="trail"
          sx={{ display: "inline-flex", alignItems: "center", gap: 1, ml: "auto", fontSize: 13, letterSpacing: "0.01em", color: "text.secondary", whiteSpace: "nowrap", transition: "color .2s" }}
        >
          {trailing}
          {chevron === "down" ? (
            <ExpandMoreIcon sx={{ fontSize: 16, transition: "transform .25s ease", transform: open ? "rotate(180deg)" : "none" }} />
          ) : (
            <ChevronRightIcon className="chev" sx={{ fontSize: 16, transition: "transform .25s ease" }} />
          )}
        </Box>
      )}
    </>
  );
  const rowSx = {
    display: "flex",
    alignItems: "center",
    gap: 2.25,
    width: "100%",
    minHeight: 64,
    px: 2.25,
    py: 1.25,
    boxSizing: "border-box",
    borderTop: "1px solid",
    borderColor: "divider",
    color: "inherit",
    textDecoration: "none",
  } as const;
  if (!interactive) return <Box sx={rowSx}>{body}</Box>;
  return (
    <ButtonBase
      {...(href ? { component: "a", href } : {})}
      onClick={(e) => {
        if (href) e.preventDefault();
        onClick?.();
      }}
      {...(chevron === "down" && { "aria-expanded": !!open })}
      sx={{
        ...rowSx,
        transition: "background-color .2s",
        "&:hover": { bgcolor: "action.hover" },
        "&:hover .trail": { color: "text.primary" },
        "&:hover .chev": { transform: "translateX(3px)" },
        "&.Mui-focusVisible": { boxShadow: (t) => `inset 0 0 0 2px ${t.palette.primary.main}` },
      }}
    >
      {body}
    </ButtonBase>
  );
}
