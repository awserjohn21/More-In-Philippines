// The lawyer a pro bono request goes to: the card at the top of the form, and the list to choose
// one from when the client arrives without one.
import { useState } from "react";
import { Box, Button, CircularProgress, Radio, Typography } from "@mui/material";
import { InitialsAvatar } from "../Utils/LawyerPrimitives";
import { shortNpub } from "../Utils/npubDisplay";
import type { LawyerOption } from "./types";

/** Display label for a lawyer — resolved name or truncated npub. */
export function lawyerLabel(lawyer: { name?: string; npub: string }): string {
  return lawyer.name || shortNpub(lawyer.npub);
}

/** "Atty. Maria Reyes", or the npub while the name has not resolved. */
export function attyName(lawyer: LawyerOption | undefined): string {
  if (!lawyer) return "the lawyer";
  if (!lawyer.name) return lawyerLabel(lawyer);
  return /^atty\b/i.test(lawyer.name) ? lawyer.name : `Atty. ${lawyer.name}`;
}

export function LawyerCard({ lawyer, onChange, disabled }: { lawyer: LawyerOption; onChange: () => void; disabled?: boolean }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 1.5, borderRadius: 1, bgcolor: "action.hover" }}>
      <InitialsAvatar name={lawyerLabel(lawyer)} size={38} src={lawyer.picture} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary">Applying to</Typography>
        <Typography sx={{ fontWeight: 600 }} noWrap>{attyName(lawyer)}</Typography>
      </Box>
      <Button size="small" onClick={onChange} disabled={disabled} sx={{ minHeight: 44, textTransform: "none" }}>Change</Button>
    </Box>
  );
}

export function LawyerPicker({
  lawyers,
  loading,
  initialId,
  onChosen,
}: {
  lawyers: LawyerOption[];
  loading: boolean;
  initialId: string;
  onChosen: (id: string) => void;
}) {
  const [picked, setPicked] = useState(initialId);
  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <Box>
        <Typography variant="h6" component="h3" sx={{ fontFamily: "inherit", fontWeight: 600 }}>Which lawyer are you asking?</Typography>
        <Typography variant="body2" color="text.secondary">Only this lawyer sees your request.</Typography>
      </Box>
      {loading ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 2 }}>
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">Loading lawyers…</Typography>
        </Box>
      ) : lawyers.length === 0 ? (
        <Typography>No lawyers are taking pro bono requests right now.</Typography>
      ) : (
        <Box role="radiogroup" aria-label="Lawyer" sx={{ display: "grid", gap: 1 }}>
          {lawyers.map((lawyer) => {
            const on = String(lawyer.id) === picked;
            return (
              <Box
                key={lawyer.id}
                component="label"
                sx={{
                  display: "flex", alignItems: "center", gap: 1.5, p: 1, pr: 1.5, minHeight: 56, borderRadius: 1, cursor: "pointer",
                  border: "1px solid", borderColor: on ? "primary.main" : "divider", bgcolor: on ? "action.selected" : "transparent",
                }}
              >
                <Radio checked={on} onChange={() => setPicked(String(lawyer.id))} value={lawyer.id} />
                <InitialsAvatar name={lawyerLabel(lawyer)} size={36} src={lawyer.picture} />
                <Typography sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>{attyName(lawyer)}</Typography>
              </Box>
            );
          })}
        </Box>
      )}
      <Button
        variant="contained"
        size="large"
        disableElevation
        disabled={!picked}
        onClick={() => onChosen(picked)}
        sx={{ minHeight: 48, textTransform: "none", fontWeight: 600 }}
      >
        {picked ? "Continue" : "Choose a lawyer to continue"}
      </Button>
    </Box>
  );
}
