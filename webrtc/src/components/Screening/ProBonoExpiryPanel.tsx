// The panel behind the top-bar pro-bono expiry chip, listing which approved forms are still
// unsaved and when each batch is removed. This runs when the lawyer clicks the chip; they would
// report a wrong download count, a missing or wrong date, or Download going nowhere.

import { Box, Button, Typography } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import { format } from "date-fns";
import { daysLeftLabel, ExpiryBatch } from "./queueRows";

interface ProBonoExpiryPanelProps {
  batches: ExpiryBatch[];
  totalForms: number;
  totalLeft: number;
  retentionDays: number;
  onDownload: () => void;
}

export default function ProBonoExpiryPanel({
  batches,
  totalForms,
  totalLeft,
  retentionDays,
  onDownload,
}: ProBonoExpiryPanelProps) {
  const downloaded = totalForms - totalLeft;
  const progressPct = totalForms > 0 ? Math.round((downloaded / totalForms) * 100) : 100;

  return (
    <Box sx={{ width: "min(380px, calc(100vw - 32px))", display: "flex", flexDirection: "column" }}>
      <Box sx={{ px: 2.25, pt: 2, pb: 1.5, display: "flex", flexDirection: "column", gap: 0.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          Pro bono forms to download
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Each approved form is deleted {retentionDays} days after you approve it.
        </Typography>
      </Box>

      <Box sx={{ px: 2.25, pb: 1.5, display: "flex", flexDirection: "column", gap: 0.75 }}>
        <Typography variant="body2" color="text.secondary">
          {downloaded} of {totalForms} downloaded
        </Typography>
        <Box sx={{ height: 6, borderRadius: 3, bgcolor: "action.hover" }} aria-hidden="true">
          <Box sx={{ width: `${progressPct}%`, height: 6, borderRadius: 3, bgcolor: "success.main" }} />
        </Box>
      </Box>

      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1.25,
          px: 2.25,
          pb: 1,
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.8px",
          color: "text.secondary",
        }}
      >
        <Box component="span" sx={{ flexGrow: 1 }}>DELETED ON</Box>
        <Box component="span">FORMS LEFT</Box>
      </Box>

      <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
        {batches.map((batch) => {
          const saved = batch.left === 0;
          return (
            <Box
              key={batch.removalDate.getTime()}
              component="li"
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1.25,
                px: 2.25,
                py: 1.5,
                borderTop: "1px solid",
                borderColor: "divider",
              }}
            >
              <Typography
                variant="body2"
                sx={{
                  flexGrow: 1,
                  color: saved ? "text.disabled" : "text.primary",
                  textDecoration: saved ? "line-through" : "none",
                }}
              >
                {format(batch.removalDate, "EEE, MMM d")}
              </Typography>
              <Typography variant="caption" color={saved ? "success.main" : "text.secondary"}>
                {saved ? "Saved" : batch.left}
              </Typography>
              {saved ? null : (
                <Box
                  component="span"
                  sx={{
                    px: 1,
                    py: 0.25,
                    borderRadius: 1,
                    bgcolor: "action.hover",
                    color: "text.secondary",
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  {daysLeftLabel(batch.daysLeft)}
                </Box>
              )}
            </Box>
          );
        })}
      </Box>

      <Box sx={{ px: 2.25, py: 2, borderTop: "1px solid", borderColor: "divider" }}>
        <Button
          fullWidth
          variant="contained"
          color={totalLeft === 0 ? "success" : "inherit"}
          startIcon={<DownloadIcon />}
          onClick={onDownload}
          sx={{
            textTransform: "none",
            fontWeight: 600,
            ...(totalLeft !== 0 ? { bgcolor: "text.primary", color: "background.paper" } : {}),
          }}
        >
          {totalLeft === 0 ? "All forms downloaded" : "Download from Approved list"}
        </Button>
      </Box>
    </Box>
  );
}
