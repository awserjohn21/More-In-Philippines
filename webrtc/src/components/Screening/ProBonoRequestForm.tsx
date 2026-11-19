// The form a client outside the Philippines fills in to ask a lawyer for free legal help, then checks
// before sending. Missing answers are listed and marked, and nothing is sent until they are fixed.
// This runs when the client opens "Request Pro Bono" and when they report "it won't send" or
// "I don't know what to write".

import { useEffect, useRef, useState, type ReactNode } from "react";
import { countryWithFlag, isCountryMismatch } from "../Utils/countryChoice";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  Link,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { createScreeningSubmission } from "./screeningApi";
import type { ScreeningSubmission } from "./types";
import { checkLocation } from "../Utils/accountCountry";
import { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import {
  ANSWER_MAX,
  composeReason,
  EMPTY_PRO_BONO_DRAFT,
  NOT_GIVEN,
  parseReason,
  proBonoErrors,
  REQUIRED_COUNT,
  REQUIRED_FIELDS,
  requiredDoneCount,
  type ProBonoDraft,
  type ProBonoField,
} from "./proBonoReason";
import { COPY, type Lang } from "./proBonoTagalog";

const FIELD_ID: Record<keyof ProBonoDraft, string> = {
  sourcesOfIncome: "pb-source",
  familyIncome: "pb-income",
  legalAid: "pb-legal-aid",
  explanation: "pb-explanation",
  documents: "pb-documents",
};
const ANSWER_ROWS: [keyof ProBonoDraft, string][] = [
  ["sourcesOfIncome", "Source/s of income"],
  ["familyIncome", "Combined monthly family income"],
  ["legalAid", "Legal aid sought"],
  ["explanation", "Why you can't pay"],
  ["documents", "Supporting documents"],
];

/** Section heading with its number, as on the Annex B form. */
function SectionHeading({ number, text }: { number: number; text: string }) {
  return (
    <Typography variant="subtitle2" sx={{ fontWeight: 700, mt: 3, mb: 1 }}>
      {number}. {text}
    </Typography>
  );
}

/**
 * Pro Bono for a client outside the Philippines: no Certificate of Indigency or declaration, only
 * the client's answers to the same questions Annex B asks. The lawyer grants or denies it in the same
 * queue, seeing the client's country and whether their device was in the Philippines when they asked.
 *
 * The answers are sent as the single `reason` the server already takes, so the lawyer queue and the
 * API are unchanged. The page shows the confirmation after `onSubmitted`.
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
  prefillReason = null,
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
  /** A declined request's note: its answers start in the boxes. */
  prefillReason?: string | null;
}) {
  const [draft, setDraft] = useState<ProBonoDraft>(() => ({
    ...EMPTY_PRO_BONO_DRAFT,
    ...(prefillReason ? parseReason(prefillReason) : {}),
  }));
  const [stage, setStage] = useState<"fill" | "check">("fill");
  const [lang, setLang] = useState<Lang>("en");
  // Nothing is marked red until the first review, as on the Philippines form.
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [focusField, setFocusField] = useState<keyof ProBonoDraft | null>(null);
  const [summaryTick, setSummaryTick] = useState(0);
  const summaryRef = useRef<HTMLDivElement>(null);

  const errors = proBonoErrors(draft);
  const missing = REQUIRED_FIELDS.filter((f) => errors[f]);
  const shown = (field: ProBonoField) => (showErrors ? errors[field] : undefined);
  const set = (patch: Partial<ProBonoDraft>) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => onDirtyChange(Object.values(draft).some((v) => v.trim() !== "")), [draft, onDirtyChange]);

  useEffect(() => {
    if (stage === "fill" && focusField) {
      document.getElementById(FIELD_ID[focusField])?.focus();
      setFocusField(null);
    }
  }, [stage, focusField]);

  useEffect(() => {
    if (summaryTick > 0) {
      summaryRef.current?.focus();
      summaryRef.current?.scrollIntoView?.({ block: "center" });
    }
  }, [summaryTick]);

  const review = () => {
    if (missing.length > 0) {
      setShowErrors(true);
      setSummaryTick((t) => t + 1);
      return;
    }
    setStage("check");
  };

  const send = async () => {
    setSending(true);
    try {
      const created = await createScreeningSubmission({
        lawyer_id: lawyerId,
        reason: composeReason(draft),
        location_check: await checkLocation(),
      });
      setDraft(EMPTY_PRO_BONO_DRAFT);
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

  const editField = (field: keyof ProBonoDraft) => {
    setFocusField(field);
    setStage("fill");
  };

  const actionBarSx = embedded
    ? { position: "sticky", bottom: 0, zIndex: 3, bgcolor: "background.paper", pt: 1.5, pb: 2, borderTop: 1, borderColor: "divider" }
    : undefined;
  const bigButton = { minHeight: 48, textTransform: "none", fontWeight: 600 } as const;

  const textAnswer = (
    field: keyof ProBonoDraft,
    label: string,
    example: string,
    opts: { multiline?: boolean; optional?: boolean } = {},
  ) => {
    const value = draft[field];
    const error = field === "documents" ? undefined : shown(field);
    return (
      <Box sx={{ mb: 2 }}>
        <TextField
          id={FIELD_ID[field]}
          label={label}
          value={value}
          onChange={(e) => set({ [field]: e.target.value })}
          placeholder={example}
          error={Boolean(error)}
          helperText={error}
          required={!opts.optional}
          multiline={opts.multiline}
          minRows={opts.multiline ? 3 : undefined}
          fullWidth
          slotProps={{ htmlInput: { maxLength: ANSWER_MAX }, inputLabel: { shrink: true } }}
        />
        {opts.multiline && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", textAlign: "right", mt: 0.5 }}>
            {`${value.length}/${ANSWER_MAX}`}
          </Typography>
        )}
      </Box>
    );
  };

  if (stage === "check") {
    return (
      <Box sx={{ display: "grid", gap: 2 }}>
        {lawyerCard}
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            Check your answers
          </Typography>
          <Typography variant="body2" color="text.secondary">
            This is what the lawyer will read.
          </Typography>
        </Box>
        <Box>
          {ANSWER_ROWS.map(([key, label]) => (
            <Box key={key} sx={{ display: "flex", gap: 1, alignItems: "flex-start", py: 1, borderTop: 1, borderColor: "divider" }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="caption" color="text.secondary">
                  {label}
                </Typography>
                <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {draft[key].trim() || NOT_GIVEN}
                </Typography>
              </Box>
              <Button size="small" onClick={() => editField(key)} aria-label={`Edit ${label}`} sx={{ minHeight: 44, textTransform: "none" }}>
                Edit
              </Button>
            </Box>
          ))}
        </Box>
        <Box sx={{ ...actionBarSx, display: "flex", flexDirection: "column", gap: 1 }}>
          <Button variant="contained" fullWidth disableElevation disabled={sending} onClick={() => void send()} sx={bigButton}>
            {sending ? (
              <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
                <CircularProgress size={18} color="inherit" />
                Sending…
              </Box>
            ) : (
              "Send request"
            )}
          </Button>
          <Button variant="text" fullWidth disabled={sending} onClick={() => setStage("fill")} sx={{ minHeight: 44, textTransform: "none" }}>
            Go back and edit
          </Button>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "grid", gap: 2 }}>
      {lawyerCard}
      <Typography variant="body2">
        Based in {countryWithFlag(country)}.{" "}
        <Button size="small" onClick={onChangeCountry} sx={{ textTransform: "none", p: 0, minWidth: 0, verticalAlign: "baseline" }}>
          Change country
        </Button>
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 200 }}>
          {`Answer these questions so the lawyer can decide. ${COPY.naRule[lang]}`}
        </Typography>
        <ToggleButtonGroup size="small" exclusive value={lang} onChange={(_, v: Lang | null) => v && setLang(v)} aria-label="Language of the questions">
          <ToggleButton value="en" sx={{ textTransform: "none", px: 1.25 }}>English</ToggleButton>
          <ToggleButton value="tl" sx={{ textTransform: "none", px: 1.25 }}>Tagalog</ToggleButton>
        </ToggleButtonGroup>
      </Box>

      <Box>
        <LinearProgress variant="determinate" value={(requiredDoneCount(draft) / REQUIRED_COUNT) * 100} sx={{ height: 6, borderRadius: 3, mb: 0.5 }} />
        <Typography variant="caption" color="text.secondary" aria-live="polite">
          {`${requiredDoneCount(draft)} of ${REQUIRED_COUNT} required answers done`}
        </Typography>
      </Box>

      {showErrors && missing.length > 0 && (
        <Alert severity="error" ref={summaryRef} tabIndex={-1}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            Please fix these before you continue:
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {missing.map((field) => (
              <li key={field}>
                <Link
                  component="button"
                  type="button"
                  variant="body2"
                  color="inherit"
                  underline="always"
                  sx={{ textAlign: "left" }}
                  onClick={() => document.getElementById(FIELD_ID[field])?.focus()}
                >
                  {errors[field]}
                </Link>
              </li>
            ))}
          </Box>
        </Alert>
      )}

      <Box>
        <SectionHeading number={1} text={COPY.personalDetails[lang]} />
        {textAnswer("sourcesOfIncome", COPY.sourcesOfIncome[lang], "Part-time cleaning work")}
        {textAnswer("familyIncome", COPY.familyIncome[lang], "JPY 90,000")}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
          {COPY.familyNote[lang]}
        </Typography>

        <SectionHeading number={2} text={COPY.legalAidHeading[lang]} />
        {textAnswer("legalAid", COPY.legalAid[lang], "My landlord kept my deposit when I moved out in March and stopped answering my messages.", { multiline: true })}

        <SectionHeading number={3} text={COPY.explanationHeading[lang]} />
        {textAnswer("explanation", COPY.explanation[lang], "I lost my job in August. My partner and I support two children on one part-time income.", { multiline: true })}

        <SectionHeading number={4} text={COPY.documentsHeading[lang]} />
        {textAnswer("documents", COPY.documents[lang], "A copy of the lease and the landlord's last message", { multiline: true, optional: true })}
      </Box>

      <Typography variant="body2" color="text.secondary">
        The lawyer reviews your request. If they approve it, you get a pro bono code to book with.
      </Typography>
      <Box sx={actionBarSx}>
        <Button variant="contained" fullWidth disableElevation onClick={review} sx={bigButton}>
          Review your request
        </Button>
      </Box>
    </Box>
  );
}
