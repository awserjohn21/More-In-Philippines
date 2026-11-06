// Shows a Host the photos from a lawyer's application one at a time, large, with a thumbnail
// for each to choose from. A missing photo says so instead of leaving a blank box.
// This runs when the user opens an application to review it and wants a closer look at the
// ID card, the live-check photo or the profile photo.
import { useState } from "react";
import { Box, ButtonBase, Card, CardContent, Typography } from "@mui/material";
import { stateColor } from "./reviewChecklist";

export interface EvidencePhoto {
  key: string;
  /** Heading above the large photo and its alt text. */
  label: string;
  /** Short name under the thumbnail. */
  short: string;
  src: string | null | undefined;
  /** Shown in the large view when there is no photo, so the Host knows what that means. */
  emptyText: string;
}

export function EvidenceViewer({
  photos,
  onOpen,
}: {
  photos: EvidencePhoto[];
  onOpen: (src: string) => void;
}) {
  const [selectedKey, setSelectedKey] = useState(photos[0].key);
  const current = photos.find((p) => p.key === selectedKey) ?? photos[0];

  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "1.6fr 1fr" }, gap: 2, alignItems: "stretch" }}>
      <Card variant="outlined">
        <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
          <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1.5, mb: 1.5 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
              {current.label}
            </Typography>
            <Typography variant="caption" sx={{ fontWeight: 600, color: (t) => stateColor(t, current.src ? "ok" : "warn") }}>
              {current.src ? "Provided" : "Not provided"}
            </Typography>
          </Box>
          {current.src ? (
            <Box
              component="img"
              src={current.src}
              alt={current.label}
              onClick={() => onOpen(current.src!)}
              sx={{ width: "100%", aspectRatio: "16/10", objectFit: "cover", borderRadius: 1, cursor: "zoom-in", display: "block", "&:hover": { opacity: 0.88 } }}
            />
          ) : (
            <Box
              sx={{
                width: "100%", aspectRatio: "16/10", boxSizing: "border-box", borderRadius: 1,
                border: "1.5px dashed", borderColor: "divider",
                display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                gap: 0.5, px: 4, textAlign: "center",
              }}
            >
              <Typography sx={{ fontWeight: 600 }}>Not provided</Typography>
              <Typography variant="body2" color="text.secondary">{current.emptyText}</Typography>
            </Box>
          )}
        </CardContent>
      </Card>

      <Box
        role="group"
        aria-label="Choose which photo to view"
        sx={{
          display: "grid", gap: 1.5, gridTemplateColumns: { xs: "repeat(3, minmax(0, 1fr))", sm: "1fr" },
          gridTemplateRows: { sm: "repeat(3, minmax(76px, 1fr))" },
        }}
      >
        {photos.map((p) => {
          const selected = p.key === current.key;
          const note = selected ? (p.src ? "Viewing" : "Viewing · not provided") : p.src ? "Provided" : "Not provided";
          return (
            <ButtonBase
              key={p.key}
              aria-pressed={selected}
              onClick={() => setSelectedKey(p.key)}
              sx={{
                display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "stretch", sm: "center" },
                gap: { xs: 0.5, sm: 1.75 }, p: 1.25, minHeight: 44, textAlign: "left", borderRadius: "12px",
                // The light theme's secondary is a saturated purple that fights the warm page, so
                // light mode uses the muted grey-blue text colour; dark mode keeps the gold.
                border: "2px solid",
                borderColor: (t) =>
                  !selected ? t.palette.divider : t.palette.mode === "dark" ? t.palette.secondary.main : t.palette.text.secondary,
                bgcolor: selected ? "action.selected" : "background.paper",
              }}
            >
              <Box
                sx={{
                  width: { xs: "100%", sm: 92 }, height: { xs: 56, sm: 60 }, flexShrink: 0, boxSizing: "border-box",
                  borderRadius: "6px", overflow: "hidden",
                  ...(p.src ? {} : { border: "1.5px dashed", borderColor: "divider" }),
                }}
              >
                {p.src && <Box component="img" src={p.src} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{p.short}</Typography>
                <Typography variant="caption" sx={{ color: (t) => stateColor(t, p.src ? "ok" : "warn") }}>{note}</Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
