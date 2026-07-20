import { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Box, Typography, Button, Divider,
  AppBar, Toolbar, Drawer, IconButton, useTheme, useMediaQuery,
} from "@mui/material";
import GavelIcon from "@mui/icons-material/Gavel";
import AssignmentIcon from "@mui/icons-material/Assignment";
import ConfirmationNumberIcon from "@mui/icons-material/ConfirmationNumber";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import LogoutIcon from "@mui/icons-material/Logout";
import MenuIcon from "@mui/icons-material/Menu";
import CloseIcon from "@mui/icons-material/Close";
import { useTokenState } from "../States/AuthStates";
import { clearNamespacedAccountInfo } from "../Utils/AuthContext";
import PendingLawyersList from "./LawyerOnboarding/PendingLawyersList";
import PendingScreeningsList from "./IndigencyScreening/PendingScreeningsList";
import TechAdminDashboard from "../TechAdmin/TechAdminDashboard";
import LawyerScheduleOverview from "../Admin/Calendar/LawyerScheduleOverview";

function SuperAdminMain() {
  const { clearAccessToken, setAuthContext } = useTokenState((state) => state);
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = () => {
    clearAccessToken();
    setAuthContext(null);
    clearNamespacedAccountInfo("super_admin");
    navigate("/superadmin/login");
  };

  const isLawyersActive = location.pathname.startsWith("/superadmin/lawyers");
  const isScreeningsActive = location.pathname.startsWith("/superadmin/screenings");
  const isTicketsActive = location.pathname.startsWith("/superadmin/tickets");
  const isScheduleActive = location.pathname.startsWith("/superadmin/schedule");

  const handleNavLawyers = () => {
    navigate("/superadmin/lawyers");
    setDrawerOpen(false);
  };

  const handleNavScreenings = () => {
    navigate("/superadmin/screenings");
    setDrawerOpen(false);
  };

  const handleNavTickets = () => {
    navigate("/superadmin/tickets");
    setDrawerOpen(false);
  };

  const handleNavSchedule = () => {
    navigate("/superadmin/schedule");
    setDrawerOpen(false);
  };

  const sidebarContent = (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: 2 }}>

      {/* Brand lockup — close button visible on mobile only */}
      <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", mb: 1 }}>
        <Box sx={{ display: "flex", flexDirection: "column" }}>
          <GavelIcon sx={{ color: "primary.light", fontSize: 28, mb: 0.5 }} />
          <Typography variant="h6" sx={{ fontWeight: 700, color: "white", lineHeight: 1.2 }}>
            MIL - Online
          </Typography>
          <Typography variant="caption" sx={{ color: "grey.400", letterSpacing: 0.5, textTransform: "uppercase" }}>
            Super Admin Portal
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

      <Button
        startIcon={<GavelIcon />}
        onClick={handleNavLawyers}
        sx={{
          color: "white",
          justifyContent: "flex-start",
          mb: 1,
          textTransform: "none",
          borderRadius: 1,
          py: { xs: 1.25, md: 0.5 },
          bgcolor: isLawyersActive ? "grey.700" : "transparent",
          borderLeft: isLawyersActive ? "3px solid" : "3px solid transparent",
          borderLeftColor: isLawyersActive ? "primary.light" : "transparent",
          pl: isLawyersActive ? 1.25 : 1.5,
          "&:hover": { bgcolor: "grey.700" },
        }}
      >
        Lawyer Onboarding
      </Button>

      <Button
        startIcon={<AssignmentIcon />}
        onClick={handleNavScreenings}
        sx={{
          color: "white",
          justifyContent: "flex-start",
          mb: 1,
          textTransform: "none",
          borderRadius: 1,
          py: { xs: 1.25, md: 0.5 },
          bgcolor: isScreeningsActive ? "grey.700" : "transparent",
          borderLeft: isScreeningsActive ? "3px solid" : "3px solid transparent",
          borderLeftColor: isScreeningsActive ? "primary.light" : "transparent",
          pl: isScreeningsActive ? 1.25 : 1.5,
          "&:hover": { bgcolor: "grey.700" },
        }}
      >
        Indigency Screening
      </Button>

      <Button
        startIcon={<ConfirmationNumberIcon />}
        onClick={handleNavTickets}
        sx={{
          color: "white",
          justifyContent: "flex-start",
          mb: 1,
          textTransform: "none",
          borderRadius: 1,
          py: { xs: 1.25, md: 0.5 },
          bgcolor: isTicketsActive ? "grey.700" : "transparent",
          borderLeft: isTicketsActive ? "3px solid" : "3px solid transparent",
          borderLeftColor: isTicketsActive ? "primary.light" : "transparent",
          pl: isTicketsActive ? 1.25 : 1.5,
          "&:hover": { bgcolor: "grey.700" },
        }}
      >
        Support Tickets
      </Button>

      <Button
        startIcon={<CalendarMonthIcon />}
        onClick={handleNavSchedule}
        sx={{
          color: "white",
          justifyContent: "flex-start",
          mb: 1,
          textTransform: "none",
          borderRadius: 1,
          py: { xs: 1.25, md: 0.5 },
          bgcolor: isScheduleActive ? "grey.700" : "transparent",
          borderLeft: isScheduleActive ? "3px solid" : "3px solid transparent",
          borderLeftColor: isScheduleActive ? "primary.light" : "transparent",
          pl: isScheduleActive ? 1.25 : 1.5,
          "&:hover": { bgcolor: "grey.700" },
        }}
      >
        Schedule Overview
      </Button>

      {/* Spacer: expands on desktop to pin logout at bottom; collapses on mobile */}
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
      {/* Mobile AppBar */}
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

      {/* Mobile Drawer */}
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

      {/* Desktop permanent sidebar */}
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

      {/* Main content */}
      <Box
        sx={{
          flexGrow: 1,
          p: { xs: 2, sm: 3, md: 4 },
          bgcolor: "grey.50",
          mt: { xs: "64px", md: 0 },
          minWidth: 0,
        }}
      >
        {isLawyersActive && <PendingLawyersList />}
        {isScreeningsActive && <PendingScreeningsList />}
        {isTicketsActive && <TechAdminDashboard />}
        {isScheduleActive && <LawyerScheduleOverview />}
      </Box>
    </Box>
  );
}

export default SuperAdminMain;
