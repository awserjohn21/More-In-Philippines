import { useEffect } from "react";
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
import { guardedBooking } from "../../Routes/bookingGuards";
import { EMBED_PREFIX } from "../../Routes/embedRoutes";
import type { Lawyer } from "./LawyerCard";

// Router 7 refuses a Router inside a Router, and the app already has one. Clearing these two
// contexts is what lets the sheet keep its own history, which is the whole point: the pages in
// it navigate as they always have, and the address the phone is showing never moves.
const NO_ROUTE = { outlet: null, matches: [], isDataRoute: false };

function Header({ lawyerName, onClose }: { lawyerName: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { key } = useLocation();
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 1, py: 0.5, borderBottom: 1, borderColor: "divider" }}>
      {key !== "default" && (
        <IconButton aria-label="Previous step" onClick={() => navigate(-1)}>
          <ArrowBackRoundedIcon />
        </IconButton>
      )}
      <Typography variant="h6" sx={{ flex: 1, pl: 1 }} noWrap>{lawyerName}</Typography>
      <IconButton aria-label="Close" onClick={onClose}>
        <CloseRoundedIcon />
      </IconButton>
    </Box>
  );
}

// Anything the booking flow sends us to that the sheet has no page for (payment return,
// consultations, login) is handled by the real router, so those leave the sheet as before.
function HandOff({ onLeave }: { onLeave: (to: string, state: unknown) => void }) {
  const { pathname, search, hash, state } = useLocation();
  useEffect(() => {
    onLeave(`${pathname}${search}${hash}`, state);
  }, [onLeave, pathname, search, hash, state]);
  return null;
}

/** Booking steps for one lawyer, opened over the lawyer list instead of loading new pages. */
export default function BookingSheet({
  lawyer,
  onClose,
  onLeave,
}: {
  lawyer: Lawyer;
  onClose: () => void;
  onLeave: (to: string, state: unknown) => void;
}) {
  return (
    <Drawer
      anchor="bottom"
      open
      onClose={onClose}
      slotProps={{ paper: { sx: { height: "92dvh", borderRadius: "18px 18px 0 0", overflow: "hidden" } } }}
    >
      <UNSAFE_LocationContext.Provider value={null as never}>
        <UNSAFE_RouteContext.Provider value={NO_ROUTE}>
          <MemoryRouter
            initialEntries={[{ pathname: `${EMBED_PREFIX}/lawyers/${lawyer.id}/bookings`, state: { lawyer } }]}
          >
            <Header lawyerName={lawyer.name} onClose={onClose} />
            <Box sx={{ flex: 1, overflowY: "auto" }}>
              <Routes>
                <Route path={`${EMBED_PREFIX}/lawyers/:lawyerId/bookings`} element={guardedBooking.lawyerBookings} />
                <Route path={`${EMBED_PREFIX}/book/:lawyerId`} element={guardedBooking.book} />
                <Route path={`${EMBED_PREFIX}/screening/certificate-indigency`} element={guardedBooking.certificate} />
                <Route path="*" element={<HandOff onLeave={onLeave} />} />
              </Routes>
            </Box>
          </MemoryRouter>
        </UNSAFE_RouteContext.Provider>
      </UNSAFE_LocationContext.Provider>
    </Drawer>
  );
}
