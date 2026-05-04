import { useNavigate } from "react-router-dom";
import { Box, Typography, Button, Divider } from "@mui/material";
import GavelIcon from "@mui/icons-material/Gavel";
import LogoutIcon from "@mui/icons-material/Logout";
import { useTokenState } from "../States/AuthStates";
import { clearNamespacedAccountInfo } from "../Utils/AuthContext";
import PendingLawyersList from "./LawyerOnboarding/PendingLawyersList";

/** Super Admin shell — sidebar nav + content area. */
function SuperAdminMain() {
  const { clearAccessToken, setAuthContext } = useTokenState((state) => state);
  const navigate = useNavigate();

  const handleLogout = () => {
    clearAccessToken();
    setAuthContext(null);
    clearNamespacedAccountInfo("super_admin");
    navigate("/superadmin/login");
  };

  return (
    <Box sx={{ display: "flex", minHeight: "100vh" }}>
      {/* Sidebar */}
      <Box
        sx={{
          width: 220,
          bgcolor: "grey.900",
          color: "white",
          display: "flex",
          flexDirection: "column",
          p: 2,
          flexShrink: 0,
        }}
      >
        <Typography variant="h6" sx={{ fontWeight: "bold", mb: 1 }}>
          Super Admin
        </Typography>
        <Typography variant="caption" sx={{ color: "grey.400", mb: 3 }}>
          MIL - Online
        </Typography>
        <Divider sx={{ borderColor: "grey.700", mb: 2 }} />
        <Button
          startIcon={<GavelIcon />}
          sx={{ color: "white", justifyContent: "flex-start", mb: 1, textTransform: "none" }}
          onClick={() => navigate("/superadmin/lawyers")}
        >
          Lawyer Onboarding
        </Button>
        <Box sx={{ flexGrow: 1 }} />
        <Divider sx={{ borderColor: "grey.700", mb: 2 }} />
        <Button
          startIcon={<LogoutIcon />}
          sx={{ color: "grey.400", justifyContent: "flex-start", textTransform: "none" }}
          onClick={handleLogout}
        >
          Logout
        </Button>
      </Box>

      {/* Main content */}
      <Box sx={{ flexGrow: 1, p: 4, bgcolor: "grey.50" }}>
        <PendingLawyersList />
      </Box>
    </Box>
  );
}

export default SuperAdminMain;
