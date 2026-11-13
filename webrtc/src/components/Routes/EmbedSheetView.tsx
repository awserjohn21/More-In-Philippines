import { useCallback, useEffect, useRef, useState } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Box, Drawer, IconButton, Typography } from "@mui/material";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import { guardedEmbedPages } from "./embedGuards";
import { EMBED_PREFIX } from "./embedRoutes";
import { Finished } from "./EmbedFinished";
import { EmbedSheetTitleContext } from "./embedSheetTitle";
import { LeaveFormDialog, LeaveGuardContext } from "../Utils/LeaveFormDialog";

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
  if (pathname.includes("/screening/")) return "Request pro bono";
  if (pathname.includes("/book/")) return "Request consult";
  if (pathname.includes("/admin/bookings/")) return "Booking request";
  if (pathname.endsWith("/admin/calendar")) return "Calendar";
  if (pathname.endsWith("/profile")) return "Profile";
  return lawyerName ?? "Book a consult";
}

function stepOf(pathname: string) {
  if (pathname.endsWith("/bookings")) return 1;
  if (pathname.includes("/book/")) return 2;
  // The pro bono form shows its own "Step n of 5"; a second bar above it read as a second count.
  return 0;
}

function Header({
  lawyerName,
  areas,
  title,
  onClose,
  guard,
}: {
  lawyerName?: string;
  areas?: string;
  title?: string | null;
  onClose: () => void;
  guard: (go: () => void) => void;
}) {
  const navigate = useNavigate();
  const { key, pathname } = useLocation();
  const finished = pathname.endsWith("/booking-done");
  const step = stepOf(pathname);
  return (
    <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
    <Box sx={{ width: 40, height: 4, borderRadius: 4, bgcolor: "divider", mx: "auto", mt: 1 }} />
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 1, pr: 1, py: 0.5 }}>
      {key !== "default" && !finished && (
        <IconButton aria-label="Previous step" onClick={() => guard(() => navigate(-1))}>
          <ArrowBackRoundedIcon />
        </IconButton>
      )}
      <Box sx={{ flex: 1, minWidth: 0, pl: 1 }}>
        <Typography component="h2" noWrap sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: 22, fontWeight: 600, lineHeight: 1.15 }}>
          {title ?? titleFor(pathname, lawyerName)}
        </Typography>
        {step === 1 && areas && <Typography variant="body2" color="text.secondary" noWrap>{areas}</Typography>}
      </Box>
      <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44 }}>
        <CloseRoundedIcon />
      </IconButton>
    </Box>
    {step > 0 && (
      <Box aria-label={`Step ${step} of 3`} sx={{ display: "flex", gap: 0.5, px: 2, pb: 1.25 }}>
        {[1, 2, 3].map((n) => (
          <Box key={n} sx={{ flex: 1, height: 3, borderRadius: 3, bgcolor: n <= step ? "primary.main" : "divider" }} />
        ))}
      </Box>
    )}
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
  const [titleOverride, setTitleOverride] = useState<string | null>(null);
  const closeRef = useRef(onClose);
  const noticeRef = useRef<string | undefined>(undefined);
  closeRef.current = onClose;
  // A page with unsent answers sets this; every way out of the sheet asks first.
  const dirtyRef = useRef(false);
  const [askLeave, setAskLeave] = useState<(() => void) | null>(null);
  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const guard = useCallback((go: () => void) => {
    if (dirtyRef.current) setAskLeave(() => go);
    else go();
  }, []);

  // The sheet takes one history entry of its own, so the phone's back button closes it first
  // and only a second press leaves the page. Every close goes through history.back() so there
  // is a single path, and leaving through onLeave deliberately does not pop it: that pop would
  // undo the navigation it just made.
  useEffect(() => {
    window.history.pushState(window.history.state, "");
    const onPop = () => {
      // The phone's back has already popped the entry: put it back and ask instead.
      if (dirtyRef.current) {
        window.history.pushState(window.history.state, "");
        setAskLeave(() => () => window.history.back());
        return;
      }
      closeRef.current(noticeRef.current);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const closeViaHistory = () => guard(() => window.history.back());
  const finish = (notice?: string) => {
    noticeRef.current = notice;
    window.history.back();
  };

  const sheetLawyer = (state as { lawyer?: { name?: string; specialization?: string[] } } | null)?.lawyer;
  const lawyerName = sheetLawyer?.name;
  const areas = sheetLawyer?.specialization?.join(" · ");
  return (
    <Drawer
      anchor="bottom"
      open
      onClose={closeViaHistory}
      /* A ceiling, not a height: fixed at 92dvh, a short step left its Continue button mid-sheet over
         empty space. */
      slotProps={{ paper: { sx: { maxHeight: "92dvh", borderRadius: "18px 18px 0 0", overflow: "hidden", bgcolor: "background.default", backgroundImage: "none" } } }}
    >
      <UNSAFE_LocationContext.Provider value={null as never}>
        <UNSAFE_RouteContext.Provider value={NO_ROUTE}>
          <MemoryRouter initialEntries={[{ pathname: to, state }]}>
            <EmbedSheetTitleContext.Provider value={setTitleOverride}>
              <Header lawyerName={lawyerName} areas={areas} title={titleOverride} onClose={closeViaHistory} guard={guard} />
              <Box sx={{ flex: 1, overflowY: "auto" }}>
                <LeaveGuardContext.Provider value={setDirty}>
                  <Routes>
                    {PAGES.map(([path, page]) => (
                      <Route key={path} path={`${EMBED_PREFIX}/${path}`} element={guardedEmbedPages[page]} />
                    ))}
                    <Route path={`${EMBED_PREFIX}/booking-done`} element={<Finished onDone={finish} />} />
                    <Route path="*" element={<HandOff onLeave={onLeave} />} />
                  </Routes>
                </LeaveGuardContext.Provider>
              </Box>
            </EmbedSheetTitleContext.Provider>
            <LeaveFormDialog
              open={askLeave !== null}
              onStay={() => setAskLeave(null)}
              onLeave={() => {
                const go = askLeave;
                setAskLeave(null);
                // Leaving discards them, so the history pop this may cause must not ask again.
                dirtyRef.current = false;
                go?.();
              }}
            />
          </MemoryRouter>
        </UNSAFE_RouteContext.Provider>
      </UNSAFE_LocationContext.Provider>
    </Drawer>
  );
}
