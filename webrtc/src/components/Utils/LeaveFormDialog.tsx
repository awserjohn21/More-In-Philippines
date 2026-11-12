// Asks before a half-filled form is closed: the answers are kept nowhere else, by design, since
// the pro bono form holds a name, an address and an income.
import { createContext, useContext, useEffect } from "react";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";

export function LeaveFormDialog({ open, onStay, onLeave }: { open: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <Dialog open={open} onClose={onStay} maxWidth="xs" fullWidth>
      <DialogTitle>Leave without sending?</DialogTitle>
      <DialogContent>
        <Typography>Your answers aren't saved anywhere. If you leave now, you'll fill them in again next time.</Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onLeave} sx={{ textTransform: "none", minHeight: 44 }}>Leave</Button>
        <Button variant="contained" onClick={onStay} sx={{ textTransform: "none", minHeight: 44 }}>Keep filling in</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Provided by the app's sheet, whose back and close buttons are outside the page holding the form. */
export const LeaveGuardContext = createContext<((dirty: boolean) => void) | null>(null);

/** Tells the sheet around this page, if any, that leaving now would lose answers. */
export function useLeaveGuard(dirty: boolean) {
  const setDirty = useContext(LeaveGuardContext);
  useEffect(() => {
    setDirty?.(dirty);
    return () => setDirty?.(false);
  }, [setDirty, dirty]);
}
