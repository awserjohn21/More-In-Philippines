import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import { Box, CircularProgress, Alert } from "@mui/material";
import { useTabPermissionState } from "../States/TabPermissionStates";
import { TAB_ORDER, TAB_META } from "./tabCatalog";

/**
 * Landing point for `/superadmin` (and any Host login's post-login redirect). Loads the tab
 * matrix and forwards to the FIRST tab the caller's role is actually granted, so a paralegal
 * whose `lawyers` tab has been disabled doesn't land on a denial panel the instant they log
 * in. Order is `TAB_ORDER` (catalog order), not the server's `ORDER BY tab_key` (alphabetical)
 * — see `SuperAdminMain.tsx`'s identical ordering choice.
 */
function SuperAdminIndexRedirect() {
  const { tabKeys, status, load } = useTabPermissionState((state) => state);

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
        <Alert severity="error">Failed to load your account. Try refreshing the page.</Alert>
      </Box>
    );
  }

  const firstPermittedTabKey = TAB_ORDER.find((key) => tabKeys.includes(key));
  if (!firstPermittedTabKey) {
    return (
      <Box sx={{ p: 4, maxWidth: 480, mx: "auto" }}>
        <Alert severity="info">
          No tabs are enabled for your account yet. Ask a Super Admin to grant access under Tab
          Permissions.
        </Alert>
      </Box>
    );
  }

  return <Navigate to={TAB_META[firstPermittedTabKey].path} replace />;
}

export default SuperAdminIndexRedirect;
