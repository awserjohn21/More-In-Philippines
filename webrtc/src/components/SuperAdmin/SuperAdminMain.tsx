import { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Box, Typography, Button, Divider,
  AppBar, Toolbar, Drawer, IconButton, useTheme, useMediaQuery,
} from "@mui/material";
import GavelIcon from "@mui/icons-material/Gavel";
import LogoutIcon from "@mui/icons-material/Logout";
import MenuIcon from "@mui/icons-material/Menu";
import { useTokenState } from "../States/AuthStates";
import { clearNamespacedAccountInfo } from "../Utils/AuthContext";
import PendingLawyersList from "./LawyerOnboarding/PendingLawyersList";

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

  const isActive = location.pathname.startsWith("/superadmin/lawyers");

  const handleNavLawyers = () => {
    navigate("/superadmin/lawyers");
    setDrawerOpen(false);
  };

  const sidebarContent = (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", p: 2 }}>
      {/* Brand lockup */}
      <Box sx={{ display: "flex", flexDirection: "column", mb: 1 }}>
        <GavelIcon sx={{ color: "primary.light", fontSize: 28, mb: 0.5 }} />
        <Typography variant="h6" sx={{ fontWeight: 700, color: "white", lineHeight: 1.2 }}>
          MIL - Online
        </Typography>
        <Typography variant="caption" sx={{ color: "grey.400", letterSpacing: 0.5, textTransform: "uppercase" }}>
          Super Admin Portal
        </Typography>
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
          bgcolor: isActive ? "grey.700" : "transparent",
          borderLeft: isActive ? "3px solid" : "3px solid transparent",
          borderLeftColor: isActive ? "primary.light" : "transparent",
          pl: isActive ? 1.25 : 1.5,
          "&:hover": { bgcolor: "grey.700" },
        }}
      >
        Lawyer Onboarding
      </Button>

      <Box sx={{ flexGrow: 1 }} />
      <Divider sx={{ borderColor: "grey.700", mb: 2 }} />

      <Button
        startIcon={<LogoutIcon />}
        sx={{
          color: "grey.400",
          justifyContent: "flex-start",
          textTransform: "none",
          borderRadius: 1,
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
        <PendingLawyersList />
      </Box>
    </Box>
  );
}

export default SuperAdminMain;
