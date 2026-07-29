import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Box, Typography, Button, Divider, Alert,
  AppBar, Toolbar, Drawer, IconButton, useTheme, useMediaQuery, Skeleton,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import GavelIcon from "@mui/icons-material/Gavel";
import LogoutIcon from "@mui/icons-material/Logout";
import MenuIcon from "@mui/icons-material/Menu";
import CloseIcon from "@mui/icons-material/Close";
import { useTokenState } from "../States/AuthStates";
import { useTabPermissionState } from "../States/TabPermissionStates";
import { clearNamespacedAccountInfo, getActiveAuthContext, AuthContextRole } from "../Utils/AuthContext";
import PendingLawyersList from "./LawyerOnboarding/PendingLawyersList";
import PendingScreeningsList from "./IndigencyScreening/PendingScreeningsList";
import TechAdminDashboard from "../TechAdmin/TechAdminDashboard";
import LawyerScheduleOverview from "../Admin/Calendar/LawyerScheduleOverview";
import TicketDeadlineCalendar from "../TechAdmin/TicketDeadlineCalendar";
import CreateInvitePage from "./Accounts/CreateInvitePage";
import AccountRosterPanel from "./Accounts/AccountRosterPanel";
import ServerLogsPage from "./ServerLogs/ServerLogsPage";
import TabPermissionsEditor from "./TabPermissions/TabPermissionsEditor";
import ProfileBadge from "../ProfileSettings/components/ProfileBadge";
import { TAB_ORDER, TAB_META, TabKey } from "./tabCatalog";

/** Render closures for each tab's pane. Deliberately NOT part of `tabCatalog.tsx` (a leaf
 * module with no component imports) so that module can be shared with `TabPermissionsEditor`
 * and `Routes.tsx` without pulling in this whole component tree. */
const TAB_RENDERERS: Record<TabKey, () => React.ReactNode> = {
  lawyers: () => <PendingLawyersList />,
  certifications: () => <PendingScreeningsList />,
  tickets: () => <TechAdminDashboard />,
  schedule: () => <LawyerScheduleOverview />,
  techadmin_calendar: () => <TicketDeadlineCalendar />,
  // Invite creation + removal/deactivation live under the same tab: both are Super-Admin-only
  // privilege-delegation actions (creating an account vs. revoking one).
  accounts: () => (
    <>
      <CreateInvitePage />
      <AccountRosterPanel />
    </>
  ),
  logs: () => <ServerLogsPage />,
  tab_permissions: () => <TabPermissionsEditor />,
  badge: () => <ProfileBadge />,
};

const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin Portal",
  tech_admin: "Tech Admin Portal",
  paralegal: "Paralegal Portal",
};

const ROLE_LOGOUT_PATH: Record<string, string> = {
  super_admin: "/superadmin/login",
  tech_admin: "/techadmin/login",
  paralegal: "/paralegal/login",
};

/** Resolves the current pathname to a tab key, tolerating a trailing-slash sub-path
 * (e.g. `/superadmin/lawyers/some-npub` still matches the `lawyers` tab). */
function matchTabKey(pathname: string): TabKey | undefined {
  return TAB_ORDER.find((key) => {
    const p = TAB_META[key].path;
    return pathname === p || pathname.startsWith(`${p}/`);
  });
}

/**
 * Shared "Host Dashboard" shell for Super Admin, Tech Admin, and Paralegal. Reads the
 * `persona_tab_permissions` matrix (via the shared `useTabPermissionState` store) to decide
 * both which sidebar buttons render AND whether the current route's pane is granted — the
 * same array drives both, so they are structurally incapable of disagreeing. The matrix is a
 * REAL authorization boundary (bounded by a code-defined ceiling, see `tabCatalog.tsx`): the
 * backend enforces the same decision independently, this is not merely a UI convenience.
 */
function SuperAdminMain() {
  const { clearAccessToken, setAuthContext } = useTokenState((state) => state);
  const { tabKeys, status, error, load } = useTabPermissionState((state) => state);
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeRole = (getActiveAuthContext() ?? "super_admin") as AuthContextRole;

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogout = () => {
    clearAccessToken();
    setAuthContext(null);
    clearNamespacedAccountInfo(activeRole);
    navigate(ROLE_LOGOUT_PATH[activeRole] ?? "/superadmin/login");
  };

  // Catalog order, not the server's `ORDER BY tab_key` (alphabetical) — deterministic sidebar
  // ordering that matches the eligibility table above.
  const visibleTabKeys = TAB_ORDER.filter((key) => tabKeys.includes(key));
  const routeTabKey = matchTabKey(location.pathname);
  const isGranted = routeTabKey ? tabKeys.includes(routeTabKey) : false;
  const firstPermittedTabKey = visibleTabKeys[0];

  const handleNav = (path: string) => {
    navigate(path);
    setDrawerOpen(false);
  };

  const sidebarContent = (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: 2 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", mb: 1 }}>
        <Box sx={{ display: "flex", flexDirection: "column" }}>
          <GavelIcon sx={{ color: "primary.light", fontSize: 28, mb: 0.5 }} />
          <Typography variant="h6" sx={{ fontWeight: 700, color: "white", lineHeight: 1.2 }}>
            MIL - Online
          </Typography>
          <Typography variant="caption" sx={{ color: "grey.400", letterSpacing: 0.5, textTransform: "uppercase" }}>
            {ROLE_LABELS[activeRole] ?? "Host Portal"}
          </Typography>
        </Box>
        <IconButton
          onClick={() => setDrawerOpen(false)}
          size="small"
          aria-label="Close menu"
          sx={{
            display: { md: "none" },
            color: "grey.400",
            mt: 0.5,
            "&:hover": { color: "white", bgcolor: "grey.800" },
          }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Box>

      <Divider sx={{ borderColor: "grey.700", mb: 2, mt: 1 }} />

      {status === "loading" &&
        Array.from({ length: 5 }).map((_, i) => (
          <Skeleton
            key={i}
            variant="rounded"
            height={36}
            sx={{ mb: 1, bgcolor: "grey.800" }}
          />
        ))}

      {status !== "loading" &&
        visibleTabKeys.map((key) => {
          const tab = TAB_META[key];
          const isActive = routeTabKey === key;
          return (
            <Button
              key={key}
              startIcon={tab.icon}
              onClick={() => handleNav(tab.path)}
              sx={{
                color: "white",
                justifyContent: "flex-start",
                mb: 1,
                textTransform: "none",
                borderRadius: 1,
                py: { xs: 1.25, md: 0.5 },
                bgcolor: isActive ? "grey.700" : "transparent",
                borderLeft: isActive ? "3px solid" : "3px solid transparent",
                borderLeftColor: isActive ? "primary.light" : "transparent",
                pl: isActive ? 1.25 : 1.5,
                "&:hover": { bgcolor: "grey.700" },
              }}
            >
              {tab.label}
            </Button>
          );
        })}

      {status === "ready" && visibleTabKeys.length === 0 && (
        <Typography variant="body2" sx={{ color: "grey.400", px: 1 }}>
          No tabs are enabled for your account yet.
        </Typography>
      )}

      <Box sx={{ flexGrow: { xs: 0, md: 1 }, mt: { xs: 1, md: 0 } }} />

      <Divider sx={{ borderColor: "grey.700", mb: 2 }} />

      <Button
        startIcon={<LogoutIcon />}
        sx={{
          color: "grey.400",
          justifyContent: "flex-start",
          textTransform: "none",
          borderRadius: 1,
          py: { xs: 1.25, md: 0.5 },
          "&:hover": { bgcolor: "grey.800" },
        }}
        onClick={handleLogout}
      >
        Logout
      </Button>
    </Box>
  );

  const renderPane = () => {
    if (status === "loading" || status === "idle") {
      return (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Skeleton variant="rounded" height={40} width="40%" />
          <Skeleton variant="rounded" height={200} />
        </Box>
      );
    }

    if (status === "error") {
      return (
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
      );
    }

    if (visibleTabKeys.length === 0) {
      return (
        <Alert severity="info">
          No tabs are enabled for your account yet. Ask a Super Admin to grant access under Tab
          Permissions.
        </Alert>
      );
    }

    if (!routeTabKey || !isGranted) {
      const deniedLabel = routeTabKey ? TAB_META[routeTabKey].label : "This section";
      return (
        <Alert
          severity="warning"
          icon={<LockIcon fontSize="inherit" />}
          action={
            firstPermittedTabKey ? (
              <Button
                color="inherit"
                size="small"
                onClick={() => navigate(TAB_META[firstPermittedTabKey].path)}
              >
                Go to {TAB_META[firstPermittedTabKey].label}
              </Button>
            ) : undefined
          }
        >
          <Typography sx={{ fontWeight: 600, mb: 0.5 }}>Tab not available</Typography>
          Your account doesn't have access to <strong>{deniedLabel}</strong>. Ask a Super Admin
          to enable it under Tab Permissions.
        </Alert>
      );
    }

    return TAB_RENDERERS[routeTabKey]();
  };

  return (
    <Box sx={{ display: "flex", minHeight: "100vh" }}>
      {isMobile && (
        <AppBar position="fixed" sx={{ bgcolor: "grey.900", boxShadow: "none" }}>
          <Toolbar>
            <IconButton color="inherit" edge="start" onClick={() => setDrawerOpen(true)} sx={{ mr: 1 }}>
              <MenuIcon />
            </IconButton>
            <GavelIcon sx={{ color: "primary.light", mr: 1, fontSize: 22 }} />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>MIL - Online</Typography>
          </Toolbar>
        </AppBar>
      )}

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        sx={{
          display: { md: "none" },
          "& .MuiDrawer-paper": { width: 240, bgcolor: "grey.900", color: "white" },
        }}
      >
        {sidebarContent}
      </Drawer>

      <Box
        sx={{
          display: { xs: "none", md: "flex" },
          width: 240,
          bgcolor: "grey.900",
          color: "white",
          flexDirection: "column",
          flexShrink: 0,
        }}
      >
        {sidebarContent}
      </Box>

      <Box
        sx={{
          flexGrow: 1,
          p: { xs: 2, sm: 3, md: 4 },
          bgcolor: "grey.50",
          mt: { xs: "64px", md: 0 },
          minWidth: 0,
        }}
      >
        {renderPane()}
      </Box>
    </Box>
  );
}

export default SuperAdminMain;
