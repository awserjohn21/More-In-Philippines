import { useEffect, useRef } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Box, Button, Drawer, IconButton, Typography } from "@mui/material";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import { guardedEmbedPages } from "./embedGuards";
import { EMBED_PREFIX } from "./embedRoutes";

// Router 7 refuses a Router inside a Router, and the app already has one. Clearing these two
// contexts is what lets the sheet keep its own history, which is the whole point: the pages in
// it navigate as they always have, and the address the phone is showing never moves.
const NO_ROUTE = { outlet: null, matches: [], isDataRoute: false };

const PAGES: [path: string, page: keyof typeof guardedEmbedPages][] = [
  ["lawyers/:lawyerId/bookings", "lawyerBookings"],
  ["book/:lawyerId", "book"],
  ["screening/certificate-indigency", "certificate"],
  ["admin/bookings/:id", "bookingDetail"],
  ["admin/calendar", "adminCalendar"],
  ["profile", "profile"],
];

function titleFor(pathname: string, lawyerName?: string) {
  if (pathname.endsWith("/booking-done")) return "Done";
  if (pathname.includes("/screening/")) return "Certificate of Indigency";
  if (pathname.includes("/book/")) return "Request consult";
  if (pathname.includes("/admin/bookings/")) return "Booking request";
  if (pathname.endsWith("/admin/calendar")) return "Calendar";
  if (pathname.endsWith("/profile")) return "Profile";
  return lawyerName ?? "Book a consult";
}

function Header({ lawyerName, onClose }: { lawyerName?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { key, pathname } = useLocation();
  const finished = pathname.endsWith("/booking-done");
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 1, py: 0.5, borderBottom: 1, borderColor: "divider" }}>
      {key !== "default" && !finished && (
        <IconButton aria-label="Previous step" onClick={() => navigate(-1)}>
          <ArrowBackRoundedIcon />
        </IconButton>
      )}
      <Typography variant="h6" sx={{ flex: 1, pl: 1 }} noWrap>{titleFor(pathname, lawyerName)}</Typography>
      <IconButton aria-label="Close" onClick={onClose}>
        <CloseRoundedIcon />
      </IconButton>
    </Box>
  );
}

// A flow that finished (booking sent, certificate submitted) says so here instead of handing the
// user to /consultations or /home, which are other menu items of the embedding app.
function Finished({ onDone }: { onDone: (notice?: string) => void }) {
  const { state } = useLocation();
  const { title, message, notice } = (state ?? {}) as { title?: string; message?: string; notice?: string };
  return (
    <Box sx={{ textAlign: "center", p: 3, display: "grid", gap: 1.5, justifyItems: "center" }}>
      <Typography variant="h5" component="h2">{title ?? "All done"}</Typography>
      {message && <Typography variant="body2" color="text.secondary">{message}</Typography>}
      <Button variant="contained" fullWidth sx={{ minHeight: 48 }} onClick={() => onDone(notice)}>Done</Button>
    </Box>
  );
}

// Anything the sheet has no page for (payment return, consultations, login) is handled by the
// real router, so those leave the sheet as they always did.
function HandOff({ onLeave }: { onLeave: (to: string, state: unknown) => void }) {
  const { pathname, search, hash, state } = useLocation();
  useEffect(() => {
    onLeave(`${pathname}${search}${hash}`, state);
  }, [onLeave, pathname, search, hash, state]);
  return null;
}

/** One embedded page, opened over the page the user is on instead of loading a new URL. */
export default function EmbedSheetView({
  to,
  state,
  onClose,
  onLeave,
}: {
  to: string;
  state: unknown;
  onClose: (notice?: string) => void;
  onLeave: (to: string, state: unknown) => void;
}) {
  const closeRef = useRef(onClose);
  const noticeRef = useRef<string | undefined>(undefined);
  closeRef.current = onClose;

  // The sheet takes one history entry of its own, so the phone's back button closes it first
  // and only a second press leaves the page. Every close goes through history.back() so there
  // is a single path, and leaving through onLeave deliberately does not pop it: that pop would
  // undo the navigation it just made.
  useEffect(() => {
    window.history.pushState(window.history.state, "");
    const onPop = () => closeRef.current(noticeRef.current);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const closeViaHistory = () => window.history.back();
  const finish = (notice?: string) => {
    noticeRef.current = notice;
    window.history.back();
  };

  const lawyerName = (state as { lawyer?: { name?: string } } | null)?.lawyer?.name;
  return (
    <Drawer
      anchor="bottom"
      open
      onClose={closeViaHistory}
      slotProps={{ paper: { sx: { height: "92dvh", borderRadius: "18px 18px 0 0", overflow: "hidden" } } }}
    >
      <UNSAFE_LocationContext.Provider value={null as never}>
        <UNSAFE_RouteContext.Provider value={NO_ROUTE}>
          <MemoryRouter initialEntries={[{ pathname: to, state }]}>
            <Header lawyerName={lawyerName} onClose={closeViaHistory} />
            <Box sx={{ flex: 1, overflowY: "auto" }}>
              <Routes>
                {PAGES.map(([path, page]) => (
                  <Route key={path} path={`${EMBED_PREFIX}/${path}`} element={guardedEmbedPages[page]} />
                ))}
                <Route path={`${EMBED_PREFIX}/booking-done`} element={<Finished onDone={finish} />} />
                <Route path="*" element={<HandOff onLeave={onLeave} />} />
              </Routes>
            </Box>
          </MemoryRouter>
        </UNSAFE_RouteContext.Provider>
      </UNSAFE_LocationContext.Provider>
    </Drawer>
  );
}
