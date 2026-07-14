import { AppBar, Toolbar, Box, IconButton, Typography, Container as MuiContainer } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { useNavigate } from "react-router-dom";
import BookingRequests from "./BookingRequests";

/** Dedicated lawyer page listing paid Lightning bookings awaiting confirmation. */
export default function BookingRequestsPage() {
  const navigate = useNavigate();
  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "grey.50", display: "flex", flexDirection: "column" }}>
      {/* AppBar */}
      <AppBar position="sticky" color="default" elevation={1}>
        <Toolbar>
          <IconButton edge="start" onClick={() => navigate("/admin/dashboard")} sx={{ mr: 1.5 }}>
            <ArrowBackIcon />
          </IconButton>
          <Typography variant="h6" sx={{ fontWeight: 700, flexGrow: 1 }}>
            Booking Requests
          </Typography>
        </Toolbar>
      </AppBar>

      <MuiContainer maxWidth="md" sx={{ py: 4 }}>
        <BookingRequests standalone />
      </MuiContainer>
    </Box>
  );
}