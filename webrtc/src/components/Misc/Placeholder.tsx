import { useNavigate } from "react-router-dom";
import { Box, Typography } from "@mui/material";

/**
 * Blank standalone page — an intentionally empty canvas/template.
 * Clicking anywhere returns to the landing page; clicking the inner slot does
 * not (so the slot stays usable for whatever gets dropped in here later).
 */
export default function Placeholder() {
  const navigate = useNavigate();

  return (
    <Box
      onClick={() => navigate("/")}
      sx={{
        minHeight: "100vh",
        bgcolor: "brand.desk",
        color: "text.primary",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        gap: 2,
        p: 3,
        cursor: "pointer",
      }}
    >
      {/* Content slot — clicks here don't dismiss. */}
      <Box
        onClick={(e) => e.stopPropagation()}
        sx={{
          width: 220,
          height: 220,
          borderRadius: 3,
          border: "1px dashed",
          borderColor: "divider",
          bgcolor: "brand.card",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "text.secondary",
          cursor: "default",
        }}
      >
        <Typography variant="overline">Drop art here</Typography>
      </Box>
      <Typography variant="overline" color="text.secondary">
        Nothing to see here
      </Typography>
      <Typography variant="caption" color="text.secondary">
        click anywhere to go back
      </Typography>
    </Box>
  );
}
