// The pro-bono form expiry countdown in the attorney portal's top bar (or, at phone width, the
// strip under it), showing how many approved forms are still unsaved and how long the soonest
// batch has before the retention sweep clears it. This runs on every lawyer page; a lawyer would
// report a missing or wrong count, a date that disagrees with the panel behind it, the panel not
// opening, or the chip showing when nothing is actually being deleted.

import { useEffect, useState } from "react";
import { Box, Popover } from "@mui/material";
import ScheduleIcon from "@mui/icons-material/Schedule";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import CheckIcon from "@mui/icons-material/Check";
import { useAppNavigate } from "../../hooks/useAppNavigate";
import { useActivityRevision } from "../Utils/realtime/useLiveRevision";
import { daysLeftLabel, expiryBatches, URGENT_WINDOW_MS } from "./queueRows";
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from "./screeningApi";
import { ScreeningSubmission } from "./types";
import ProBonoExpiryPanel from "./ProBonoExpiryPanel";

interface ProBonoExpiryChipProps {
  variant: "desktop" | "mobile";
}

export default function ProBonoExpiryChip({ variant }: ProBonoExpiryChipProps) {
  const navigate = useAppNavigate();
  const activityRevision = useActivityRevision();
  const [items, setItems] = useState<ScreeningSubmission[]>([]);
  const [retentionDays, setRetentionDays] = useState(7);
  const [sweepEnabled, setSweepEnabled] = useState(false);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);

  // The window rarely changes, so it is read once rather than on every live update.
  useEffect(() => {
    let cancelled = false;
    fetchRetentionPolicyOrDefault().then((policy) => {
      if (cancelled) return;
      setSweepEnabled(policy.enabled);
      setRetentionDays(policy.retention_days);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Nothing to show when the sweep is off, so there is nothing worth fetching either.
    if (!sweepEnabled) return;
    let cancelled = false;
    listScreeningSubmissions("lawyer")
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activityRevision, sweepEnabled]);

  // Nothing is being deleted on a deployment without the sweep running, so a countdown here
  // would promise a deletion that never happens.
  if (!sweepEnabled) return null;

  const { batches, totalForms, totalLeft, soonest } = expiryBatches(items, new Date(), retentionDays);
  if (totalForms === 0) return null;

  const allDone = totalLeft === 0;
  const hot = !allDone && soonest !== null && soonest.removalDate.getTime() - Date.now() <= URGENT_WINDOW_MS;

  const Icon = allDone ? CheckIcon : hot ? WarningAmberIcon : ScheduleIcon;
  const accentColor = allDone ? "success.main" : hot ? "error.main" : "warning.main";
  const mainText = allDone
    ? "All forms saved"
    : totalLeft === 1
      ? "1 form expires"
      : `${totalLeft} forms expire`;

  const open = Boolean(anchorEl);

  // Desktop rides transparently on the dark AppBar, matching its other icon buttons exactly
  // (`brand.onDark`, the same `rgba(255,255,255,0.2)` border). Mobile sits on the ordinary page
  // background as its own filled strip, so it needs real theme colors instead of white-on-dark.
  const isMobileVariant = variant === "mobile";
  const borderColor = isMobileVariant
    ? allDone || hot
      ? accentColor
      : "divider"
    : allDone || hot
      ? accentColor
      : "rgba(255,255,255,0.2)";
  const mainTextColor = isMobileVariant ? "text.primary" : "#FFFFFF";
  const dotColor = isMobileVariant ? "text.disabled" : "rgba(255,255,255,0.4)";

  return (
    <>
      <Box
        component="button"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e: React.MouseEvent<HTMLElement>) => setAnchorEl(e.currentTarget)}
        sx={{
          height: 44,
          px: 1.75,
          display: "flex",
          alignItems: "center",
          gap: 1,
          border: "1px solid",
          borderColor,
          borderRadius: "10px",
          bgcolor: isMobileVariant ? "background.paper" : "transparent",
          color: isMobileVariant ? "text.primary" : "brand.onDark",
          font: "inherit",
          fontSize: 13,
          fontWeight: 500,
          cursor: "pointer",
          whiteSpace: "nowrap",
          flexShrink: 0,
          width: isMobileVariant ? "100%" : "auto",
          justifyContent: isMobileVariant ? "flex-start" : "center",
        }}
      >
        <Icon sx={{ fontSize: 18, color: accentColor }} />
        <Box component="span" sx={{ color: mainTextColor }}>{mainText}</Box>
        {allDone ? null : (
          <>
            <Box component="span" aria-hidden="true" sx={{ color: dotColor }}>·</Box>
            <Box component="span" sx={{ color: accentColor }}>{daysLeftLabel(soonest?.daysLeft ?? 0)}</Box>
          </>
        )}
      </Box>

      <Popover
        open={open}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <ProBonoExpiryPanel
          batches={batches}
          totalForms={totalForms}
          totalLeft={totalLeft}
          retentionDays={retentionDays}
          onDownload={() => {
            setAnchorEl(null);
            navigate("/lawyer/screening?filter=approved");
          }}
        />
      </Popover>
    </>
  );
}
