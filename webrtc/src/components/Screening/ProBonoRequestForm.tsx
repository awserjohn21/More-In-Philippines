import { useState } from "react";
import { countryWithFlag, isCountryMismatch } from "../Utils/countryChoice";
import { Box, Button, Card, CardContent, FormControl, InputLabel, MenuItem, Select, TextField, Typography } from "@mui/material";
import { createScreeningSubmission } from "./screeningApi";
import type { LawyerOption, ScreeningSubmission } from "./types";
import { checkLocation } from "../Utils/accountCountry";
import { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";

/**
 * Pro Bono for a client outside the Philippines: no Certificate of Indigency or declaration, only
 * the lawyer and the client's reason. The lawyer grants or denies it in the same queue, seeing the
 * client's country and whether their device was in the Philippines when they asked.
 */
export default function ProBonoRequestForm({
  country,
  lawyers,
  loadingLawyers,
  initialLawyerId,
  onChangeCountry,
  onSubmitted,
  onCountryMismatch,
}: {
  country: string;
  lawyers: LawyerOption[];
  loadingLawyers: boolean;
  initialLawyerId: string;
  onChangeCountry: () => void;
  onSubmitted: (created: ScreeningSubmission) => void;
  /** The server wanted the other country's form: the page reloads the account's country. */
  onCountryMismatch?: () => void;
}) {
  const [lawyerId, setLawyerId] = useState(initialLawyerId);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);

  const submit = async () => {
    const id = Number(lawyerId);
    if (!id) {
      showAlert("Choose the lawyer you are asking.", "warning");
      return;
    }
    if (!reason.trim()) {
      showAlert("Tell the lawyer why you are asking for Pro Bono.", "warning");
      return;
    }
    setSending(true);
    try {
      const created = await createScreeningSubmission({
        lawyer_id: id,
        reason: reason.trim(),
        location_check: await checkLocation(),
      });
      const lawyerName = lawyers.find((l) => l.id === id)?.name || "the lawyer";
      setReason("");
      onSubmitted(created);
      showAlert(`Request sent to ${lawyerName}. You will be notified when they decide.`, "success");
    } catch (err) {
      const message = extractApiError(err);
      if (isCountryMismatch(message) && onCountryMismatch) {
        onCountryMismatch();
        showAlert("Your country was changed elsewhere, so this form was updated to match it. Please check it and send again.", "warning");
      } else {
        showAlert(message, "danger");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Card elevation={0} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
          Request Pro Bono
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Based in {countryWithFlag(country)}. Pro Bono here asks for
          a short note about your situation.{" "}
          <Button size="small" onClick={onChangeCountry} sx={{ textTransform: "none", p: 0, minWidth: 0 }}>
            Change country
          </Button>
        </Typography>
        <FormControl fullWidth sx={{ mb: 3 }} disabled={sending || loadingLawyers}>
          <InputLabel id="probono-lawyer-label">Lawyer</InputLabel>
          <Select
            labelId="probono-lawyer-label"
            label="Lawyer"
            value={lawyerId}
            onChange={(e) => setLawyerId(e.target.value)}
          >
            {lawyers.map((l) => (
              <MenuItem key={l.id} value={String(l.id)}>
                {l.name || `${l.npub.slice(0, 12)}…`}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <TextField
          label="Why are you asking for Pro Bono?"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          helperText="Describe your situation, for example your income and the legal problem. The lawyer reads this to decide."
          multiline
          minRows={3}
          fullWidth
          disabled={sending}
          sx={{ mb: 2 }}
        />
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          The lawyer reviews your request. If they approve it, your Pro Bono code appears in MoreInLaw
          and you can book with it.
        </Typography>
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Button variant="contained" onClick={() => void submit()} disabled={sending}>
            {sending ? "Sending…" : "Send request"}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
