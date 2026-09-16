import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Alert, Button, CircularProgress } from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import { useTabPermissionState } from "../States/TabPermissionStates";
import { TAB_META, TabKey } from "../SuperAdmin/tabCatalog";

interface TabGuardProps {
  tabKey: TabKey;
  children: React.ReactElement;
}

/**
 * Gates a non-shell Host Dashboard route (e.g. `/superadmin/lawyers/:npub`) by the same
 * `persona_tab_permissions` matrix that drives `SuperAdminMain`'s sidebar/pane. Deliberately
 * separate from `ProtectedRoute`: that component's only failure mode is "you are not who you
 * say you are" and its only remedy is a login redirect. Tab denial is "you are correctly
 * logged in but lack a grant" — folding the two into one component with one remedy is exactly
 * how a denied tab used to read as a forced logout.
 *
 * CURRENTLY UNUSED, deliberately kept. Its two consumers were `/superadmin/screenings/:id`
 * (gone with the certifications tab) and `/superadmin/lawyers/:npub` (now rendered through
 * `SuperAdminMain`, which makes the same check inline). Every `/superadmin/*` route goes
 * through the shell today, so nothing is left outside it to guard — but the moment one is
 * added back, this is the tested piece that gates it.
 *
 * Nest INSIDE `ProtectedRoute`, never outside: `ProtectedRoute` renders `null` until auth
 * (including its silent re-auth path) has resolved, so this component can't mount, fetch, or
 * decide before a valid bearer token exists — eliminating the loading race for free.
 */
function TabGuard({ tabKey, children }: TabGuardProps) {
  const navigate = useNavigate();
  const { tabKeys, status, error, load } = useTabPermissionState((state) => state);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading" || status === "idle") {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", p: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (status === "error") {
    return (
      <Box sx={{ p: 4, maxWidth: 480, mx: "auto" }}>
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => load({ force: true })}>
              Retry
            </Button>
          }
        >
          {error ?? "Failed to load your tab permissions."}
        </Alert>
      </Box>
    );
  }

  if (!tabKeys.includes(tabKey)) {
    return (
      <Box sx={{ p: 4, maxWidth: 480, mx: "auto" }}>
        <Alert severity="warning" icon={<LockIcon fontSize="inherit" />}>
          <Box sx={{ fontWeight: 600, mb: 0.5 }}>Tab not available</Box>
          Your account doesn't have access to <strong>{TAB_META[tabKey].label}</strong>. Ask a
          Super Admin to enable it under Tab Permissions.
        </Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate("/superadmin")}>
          Back to dashboard
        </Button>
      </Box>
    );
  }

  return children;
}

export default TabGuard;
