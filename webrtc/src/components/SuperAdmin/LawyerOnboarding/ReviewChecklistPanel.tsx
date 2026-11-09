// Shows a Host, beside a lawyer's application, which checks are done and which are still open.
// If it misreads a check, a Host may approve an application believing a step passed.
// This runs when the user opens an application to review it, on a wide screen as a side
// panel and on a phone as a one-line summary that opens to the full list.
import { useState } from "react";
import { Box, ButtonBase, Collapse, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { stateColor, summarise, type CheckState, type ReviewCheck } from "./reviewChecklist";

const GLYPH: Record<CheckState, string> = { ok: "✓", warn: "!", idle: "–" };

function SegmentBar({ checks }: { checks: ReviewCheck[] }) {
  const t = useTheme();
  return (
    <Box aria-hidden sx={{ display: "flex", gap: "3px", mt: 1.25 }}>
      {checks.map((c) => (
        <Box
          key={c.key}
          sx={{
            flex: 1,
            height: 5,
            borderRadius: "3px",
            bgcolor: c.state === "idle" ? "divider" : stateColor(t, c.state),
          }}
        />
      ))}
    </Box>
  );
}

function CheckList({ checks }: { checks: ReviewCheck[] }) {
  const t = useTheme();
  return (
    <Box component="ul" data-testid="review-checklist-list" sx={{ listStyle: "none", m: 0, p: 0 }}>
      {checks.map((c) => {
        const color = stateColor(t, c.state);
        return (
          <Box
            key={c.key}
            component="li"
            sx={{ display: "flex", alignItems: "center", gap: 1.25, py: 1.1, borderBottom: "1px solid", borderColor: "divider" }}
          >
            {/* The note beside it says the same in words, so the glyph is not the only signal. */}
            <Box
              aria-hidden
              sx={{
                width: 22, height: 22, flexShrink: 0, borderRadius: "50%",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: "0.75rem", fontWeight: 700,
                color, bgcolor: c.state === "idle" ? "divider" : alpha(color, 0.16),
              }}
            >
              {GLYPH[c.state]}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{c.label}</Typography>
              <Typography variant="caption" color="text.secondary">{c.note}</Typography>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

const CARD_SX = {
  bgcolor: "brand.card",
  border: "1px solid",
  borderColor: "divider",
  borderRadius: "12px",
};

export function ReviewChecklistPanel({
  checks,
  variant,
  children,
}: {
  checks: ReviewCheck[];
  variant: "rail" | "summary";
  /** The decision buttons, shown under the list in the rail. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { clear, open: openCount, total } = summarise(checks);

  if (variant === "summary") {
    return (
      <Box sx={CARD_SX}>
        <ButtonBase
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="review-checklist-region"
          sx={{ width: "100%", display: "block", textAlign: "left", p: 1.75, minHeight: 44, borderRadius: "12px" }}
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Box sx={{ flexGrow: 1 }}>
              <Typography sx={{ fontWeight: 600 }}>Review checklist</Typography>
              <Typography variant="body2" color="text.secondary">
                {`${openCount} of ${total} checks still open`}
              </Typography>
            </Box>
            <ExpandMoreIcon sx={{ transition: "transform 0.2s", transform: open ? "rotate(180deg)" : "none" }} />
          </Box>
          <SegmentBar checks={checks} />
        </ButtonBase>
        <Collapse in={open} unmountOnExit>
          <Box id="review-checklist-region" sx={{ px: 1.75, pb: 1 }}>
            <CheckList checks={checks} />
          </Box>
        </Collapse>
      </Box>
    );
  }

  return (
    <Box component="aside" aria-label="Review checklist" sx={{ ...CARD_SX, position: "sticky", top: 16, p: 2.25 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <Typography variant="h6" sx={{ fontSize: "1.35rem" }}>Review checklist</Typography>
        <Typography variant="body2" color="text.secondary">{`${clear} of ${total} clear`}</Typography>
      </Box>
      <SegmentBar checks={checks} />
      <Box sx={{ mt: 1 }}>
        <CheckList checks={checks} />
      </Box>
      {children}
    </Box>
  );
}
