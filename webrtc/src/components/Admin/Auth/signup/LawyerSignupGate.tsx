import React from "react";
import { Box, Typography } from "@mui/material";
import { WEB_LAWYER_SIGNUP_ENABLED } from "../../../../config/api";
import { useProductName } from "../../../States/BrandingState";
import { usePageTitle } from "../../../Chat/unreadTitle";

/** Renders the web lawyer signup, or a notice pointing to the app when WEB_LAWYER_SIGNUP is off. */
const LawyerSignupGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  usePageTitle("Lawyer sign-up");
  const productName = useProductName();
  if (WEB_LAWYER_SIGNUP_ENABLED) return <>{children}</>;
  return (
    <Box sx={{ maxWidth: 480, mx: "auto", mt: 10, px: 2, textAlign: "center" }}>
      <Typography variant="h5" component="h1" gutterBottom>
        Lawyer verification now happens in the {productName} app
      </Typography>
      <Typography color="text.secondary">
        Download the {productName} app to verify as a lawyer, then sign in here.
      </Typography>
    </Box>
  );
};

export default LawyerSignupGate;
