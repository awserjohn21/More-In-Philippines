// The separate organization icon on the Branding page: a picture shown as uploaded in the
// organization list and on relays, for an identity the recoloured icon cannot give, such as another
// background or a logo with the brand name. The Host can also show it across the whole instance.
// When the icon is refused as too large or the wrong type, or the organization list still shows
// the old logo, the choice they made is here.

import { useRef } from "react";
import { Box, Button, FormControlLabel, Stack, Switch, Typography } from "@mui/material";

interface Props {
  icon: string | null;
  everywhere: boolean;
  accept: string;
  onPick: (file: File) => void;
  onClear: () => void;
  onEverywhere: (on: boolean) => void;
}

export default function OrgIconPicker({ icon, everywhere, accept, onPick, onClear, onEverywhere }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <Box data-testid="org-icon-picker" sx={{ mt: 2 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
        Shown as uploaded in the organization list and on relays, so it can have its own background or
        carry the brand name.
      </Typography>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        {icon && (
          <Box component="img" data-testid="org-icon-preview" src={icon} alt="" sx={{ height: 64, maxWidth: 200, objectFit: "contain", display: "block" }} />
        )}
        <Button size="small" variant="contained" onClick={() => fileRef.current?.click()}>
          {icon ? "Replace organization icon" : "Upload organization icon"}
        </Button>
        {icon && (
          <Button size="small" color="inherit" onClick={onClear} sx={{ textTransform: "none" }}>
            Remove organization icon
          </Button>
        )}
      </Stack>
      <input
        ref={fileRef}
        data-testid="org-icon-file"
        type="file"
        accept={accept}
        hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }}
      />
      <FormControlLabel
        sx={{ display: "flex", mt: 0.5, mx: 0 }}
        control={<Switch size="small" checked={everywhere && !!icon} disabled={!icon} onChange={(e) => onEverywhere(e.target.checked)} />}
        label="Use across the whole instance"
      />
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
        Off: only the organization list shows it. On: it replaces the logo everywhere.
      </Typography>
    </Box>
  );
}
