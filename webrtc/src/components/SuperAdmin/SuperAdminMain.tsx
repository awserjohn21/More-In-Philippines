import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import { InactiveLawyersList } from './LawyerCleanup/InactiveLawyersList';
import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Box, Typography, Button, Divider,
  AppBar, Toolbar, Drawer, IconButton, useTheme, useMediaQuery,
} from "@mui/material";
import GavelIcon from "@mui/icons-material/Gavel";
import AssignmentIcon from "@mui/icons-material/Assignment";
import ConfirmationNumberIcon from "@mui/icons-material/ConfirmationNumber";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import EventNoteIcon from "@mui/icons-material/EventNote";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import ArticleIcon from "@mui/icons-material/Article";
import TuneIcon from "@mui/icons-material/Tune";
import LogoutIcon from "@mui/icons-material/Logout";
import MenuIcon from "@mui/icons-material/Menu";
import CloseIcon from "@mui/icons-material/Close";
import api from "../Utils/apiClient";
import { useTokenState } from "../States/AuthStates";
import { clearNamespacedAccountInfo, getActiveAuthContext, AuthContextRole } from "../Utils/AuthContext";
import PendingLawyersList from "./LawyerOnboarding/PendingLawyersList";
import PendingScreeningsList from "./IndigencyScreening/PendingScreeningsList";
import TechAdminDashboard from "../TechAdmin/TechAdminDashboard";
import LawyerScheduleOverview from "../Admin/Calendar/LawyerScheduleOverview";
import TicketDeadlineCalendar from "../TechAdmin/TicketDeadlineCalendar";
import CreateInvitePage from "./Accounts/CreateInvitePage";
import ServerLogsPage from "./ServerLogs/ServerLogsPage";
import TabPermissionsEditor from "./TabPermissions/TabPermissionsEditor";

/** Fixed, code-defined universe of dashboard tabs. Enablement per role is Host-configurable
 * (see `/api/tab_permissions/me`); this lookup only supplies icon/label/path/component,
 * which are NOT admin-editable. */
const TAB_CONFIG: Record<
  string,
  { label: string; icon: React.ReactNode; path: string; render: () => React.ReactNode }
> = {
  lawyers: {
    label: "Lawyer Onboarding",
    icon: <GavelIcon />,
    path: "/superadmin/lawyers",
    render: () => <PendingLawyersList />,
  },
  certifications: {
    label: "Indigency Screening",
    icon: <AssignmentIcon />,
    path: "/superadmin/screenings",
    render: () => <PendingScreeningsList />,
  },
  tickets: {
    label: "Support Tickets",
    icon: <ConfirmationNumberIcon />,
    path: "/superadmin/tickets",
    render: () => <TechAdminDashboard />,
  },
  schedule: {
    label: "Schedule Overview",
    icon: <CalendarMonthIcon />,
    path: "/superadmin/schedule",
    render: () => <LawyerScheduleOverview />,
  },
  techadmin_calendar: {
    label: "Ticket Calendar",
    icon: <EventNoteIcon />,
    path: "/techadmin/calendar",
    render: () => <TicketDeadlineCalendar />,
  },
  accounts: {
    label: "Account Invites",
    icon: <GroupAddIcon />,
    path: "/superadmin/accounts",
    render: () => <CreateInvitePage />,
  },
  logs: {
    label: "Server Logs",
    icon: <ArticleIcon />,
    path: "/superadmin/logs",
    render: () => <ServerLogsPage />,
  },
  tab_permissions: {
    label: "Tab Permissions",
    icon: <TuneIcon />,
    path: "/superadmin/permissions",
    render: () => <TabPermissionsEditor />,
  },
  lawyer_cleanup: {
    label: "Inactive Accounts",
    icon: <DeleteSweepIcon />,
    path: "/superadmin/cleanup",
    render: () => <InactiveLawyersList />,
  },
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

/**
 * Shared "Host Dashboard" shell for Super Admin, Tech Admin, and Paralegal. On mount,
 * fetches `GET /api/tab_permissions/me` to determine which tabs to render — a
 * runtime, Host-configurable decision rather than a hardcoded role->tab map. This is
 * a UI-convenience surface only: every underlying data endpoint keeps its own
 * independent role guard, so a tampered/forged tab list can never escalate access.
 */
function SuperAdminMain() {
  const { clearAccessToken, setAuthContext } = useTokenState((state) => state);
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tabKeys, setTabKeys] = useState<string[] | null>(null);

  const activeRole = (getActiveAuthContext() ?? "super_admin") as AuthContextRole;

  useEffect(() => {
    let cancelled = false;
    api
      .get("/api/tab_permissions/me")
      .then((resp) => {
        if (!cancelled) setTabKeys(resp.data.tab_keys ?? []);
      })
      .catch(() => {
        if (!cancelled) setTabKeys([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogout = () => {
    clearAccessToken();
    setAuthContext(null);
    clearNamespacedAccountInfo(activeRole);
    navigate(ROLE_LOGOUT_PATH[activeRole] ?? "/superadmin/login");
  };

  const visibleTabKeys = (tabKeys ?? []).filter((key) => TAB_CONFIG[key]);
  const activeTabKey = visibleTabKeys.find((key) =>
    location.pathname.startsWith(TAB_CONFIG[key].path)
  );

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

      {visibleTabKeys.map((key) => {
        const tab = TAB_CONFIG[key];
        const isActive = activeTabKey === key;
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
        {activeTabKey && TAB_CONFIG[activeTabKey].render()}
      </Box>
    </Box>
  );
}

export default SuperAdminMain;
