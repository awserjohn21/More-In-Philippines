import { useEffect, useState, type ReactNode } from "react";
import { countryWithFlag, isCountryMismatch } from "../Utils/countryChoice";
import { Box, Button, CircularProgress, TextField, Typography } from "@mui/material";
import { createScreeningSubmission } from "./screeningApi";
import type { ScreeningSubmission } from "./types";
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
  lawyerId,
  lawyerCard,
  embedded,
  onChangeCountry,
  onSubmitted,
  onCountryMismatch,
  onDirtyChange,
}: {
  country: string;
  lawyerId: number;
  lawyerCard: ReactNode;
  embedded: boolean;
  onChangeCountry: () => void;
  onSubmitted: (created: ScreeningSubmission) => void;
  /** The server wanted the other country's form: the page reloads the account's country. */
  onCountryMismatch?: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const missing = !reason.trim();

  useEffect(() => onDirtyChange(reason.trim() !== ""), [reason, onDirtyChange]);

  const submit = async () => {
    if (missing) {
      setTouched(true);
      document.getElementById("pb-reason")?.focus();
      return;
    }
    setSending(true);
    try {
      const created = await createScreeningSubmission({
        lawyer_id: lawyerId,
        reason: reason.trim(),
        location_check: await checkLocation(),
      });
      setReason("");
      onSubmitted(created);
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
    <Box sx={{ display: "grid", gap: 2.5 }}>
      {lawyerCard}
      <Typography variant="body2">
        Based in {countryWithFlag(country)}. Outside the Philippines you only tell the lawyer why you're asking.{" "}
        <Button size="small" onClick={onChangeCountry} sx={{ textTransform: "none", p: 0, minWidth: 0, verticalAlign: "baseline" }}>
          Change country
        </Button>
      </Typography>
      <TextField
        id="pb-reason"
        label="Why are you asking for pro bono help?"
        required
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onBlur={() => setTouched(true)}
        error={touched && missing}
        helperText={
          touched && missing
            ? "Tell the lawyer why you're asking, so they can decide."
            : "Tell the lawyer about your situation, for example your income and the legal problem."
        }
        multiline
        minRows={4}
        fullWidth
        disabled={sending}
      />
      <Typography variant="body2" color="text.secondary">
        The lawyer reviews your request. If they approve it, you get a pro bono code to book with.
      </Typography>
      <Box
        sx={embedded ? { position: "sticky", bottom: 0, zIndex: 3, bgcolor: "background.paper", pt: 1.5, pb: 2, borderTop: 1, borderColor: "divider" } : undefined}
      >
        <Button
          variant="contained"
          fullWidth
          disableElevation
          onClick={() => void submit()}
          disabled={sending}
          sx={{ minHeight: 48, textTransform: "none", fontWeight: 600 }}
        >
          {sending ? (
            <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
              <CircularProgress size={18} color="inherit" />
              Sending…
            </Box>
          ) : (
            "Send request"
          )}
        </Button>
      </Box>
    </Box>
  );
}
