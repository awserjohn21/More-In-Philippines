// The Philippines pro bono request: the Annex B declaration, the Certificate of Indigency and the
// required signed copy of the declaration, asked in five steps instead of one long page. What is stored in form_data is unchanged; only the
// asking changed, so the lawyer's review and the form's removal schedule work as they did.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  IconButton,
  InputAdornment,
  LinearProgress,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";

import {
  buildFormData,
  EMPTY_DECLARATION,
  FIELD_LABELS,
  GROUND_LABELS,
  setHasEmployer,
  stepProblems,
  type DeclarationDraft,
  type DeclarationStep,
  type FieldProblem,
  type ProblemKey,
} from "./declarationForm";

type Lang = "en" | "tl";
type FieldKey = keyof typeof FIELD_LABELS;
type Key = ProblemKey | "certificate" | "signedCopy";

const STEPS = [
  { title: "About you", intro: "As it will appear on your declaration." },
  { title: "Your income", intro: "The lawyer uses this to check that you qualify." },
  { title: "Your case", intro: "What you need help with, and why you qualify." },
  { title: "Documents", intro: "Your barangay certificate, your signed declaration, and any other papers you can show." },
  { title: "Check and send", intro: "Make sure everything is right. You can still change any part." },
];
const DECLARATION_STEPS: DeclarationStep[] = ["about", "income", "case"];
const DOCUMENTS = 3;
const REVIEW = 4;

const HELP: Partial<Record<FieldKey, string>> = {
  city: "The city where you sign this, usually where you live.",
  contact_number: "So the lawyer can reach you.",
  sources_of_income: 'Write "None" if you have no income.',
  combined_monthly_family_income: "Add the monthly income of your parents, brothers and sisters, spouse and children.",
  legal_aid_services_sought: "In your own words, for example eviction, unpaid wages or a case filed against you.",
  explanation_of_applicable_ground: "Say why the statements you ticked are true, for example how many people your income supports.",
};

const CERTIFICATE_TYPES = ["image/png", "image/jpeg"];
/** The signed declaration comes back from a scanner as often as from a phone camera. */
const SIGNED_COPY_TYPES = ["application/pdf", "image/png", "image/jpeg"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface ProBonoAnswers {
  declaration: DeclarationDraft;
  certificate: File;
  signedCopy: File;
}

const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default function ProBonoSteps({
  lawyerCard,
  profileName,
  sending,
  embedded,
  onSend,
  onLeave,
  onDownloadDeclaration,
  onDirtyChange,
}: {
  lawyerCard: ReactNode;
  /** The client's own profile name, prefilled into Full name once it resolves. */
  profileName: string | null;
  sending: boolean;
  embedded: boolean;
  onSend: (answers: ProBonoAnswers) => void;
  /** Back from the first step. */
  onLeave: () => void;
  onDownloadDeclaration: (formData: unknown) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [step, setStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  const [draft, setDraft] = useState<DeclarationDraft>(EMPTY_DECLARATION);
  const [hasEmployer, setHasEmployerAnswer] = useState<boolean | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  /** Fields left at least once, or marked by Next: errors show only for these, so the red is earned. */
  const [touched, setTouched] = useState<Set<Key>>(new Set());
  const [alertOpen, setAlertOpen] = useState(false);
  const [certificate, setCertificate] = useState<File | null>(null);
  const [certificateError, setCertificateError] = useState<string | null>(null);
  const [signedCopy, setSignedCopy] = useState<File | null>(null);
  const [signedCopyError, setSignedCopyError] = useState<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (profileName && !touched.has("full_name")) {
      setDraft((d) => (d.full_name ? d : { ...d, full_name: profileName }));
    }
  }, [profileName, touched]);

  const dirty =
    certificate !== null ||
    signedCopy !== null ||
    hasEmployer !== null ||
    JSON.stringify({ ...draft, full_name: draft.full_name === profileName ? "" : draft.full_name }) !==
      JSON.stringify(EMPTY_DECLARATION);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const previewUrl = useMemo(() => (certificate ? URL.createObjectURL(certificate) : null), [certificate]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const shownStep = useRef(step);
  // Only on a step change: on first render it would scroll the page header out of view.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    topRef.current?.scrollIntoView({ block: "start" });
  }, [step]);

  const problems: (FieldProblem | { key: Key; message: string })[] =
    step < DOCUMENTS
      ? stepProblems(DECLARATION_STEPS[step], draft, hasEmployer)
      : step === DOCUMENTS
        ? [
            ...(certificate ? [] : [{ key: "certificate" as const, message: "Add a photo of your Certificate of Indigency." }]),
            ...(signedCopy ? [] : [{ key: "signedCopy" as const, message: "Add the signed copy of your declaration." }]),
          ]
        : [];
  const errorOf = (key: Key) => (touched.has(key) ? problems.find((p) => p.key === key)?.message ?? null : null);
  const touch = (key: Key) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)));

  const goTo = (target: number) => {
    setAlertOpen(false);
    setStep(target);
  };

  const next = () => {
    if (problems.length > 0) {
      setTouched((t) => new Set([...t, ...problems.map((p) => p.key)]));
      setAlertOpen(true);
      const first = document.getElementById(`pb-${problems[0].key}`);
      first?.scrollIntoView({ block: "center" });
      first?.focus();
      return;
    }
    if (step === REVIEW) {
      if (certificate && signedCopy) onSend({ declaration: draft, certificate, signedCopy });
      return;
    }
    goTo(returnToReview ? REVIEW : step + 1);
    setReturnToReview(false);
  };

  const back = () => {
    if (step === 0) onLeave();
    else goTo(returnToReview ? REVIEW : step - 1);
    setReturnToReview(false);
  };

  const edit = (target: number) => {
    setReturnToReview(true);
    goTo(target);
  };

  const field = (
    key: FieldKey,
    opts: {
      multiline?: boolean;
      required?: boolean;
      help?: string;
      inputMode?: "tel" | "decimal";
      autoComplete?: string;
      peso?: boolean;
    } = {},
  ) => {
    const error = errorOf(key);
    return (
      <TextField
        id={`pb-${key}`}
        fullWidth
        required={opts.required ?? true}
        disabled={sending}
        label={FIELD_LABELS[key][lang]}
        value={draft[key]}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
        onBlur={() => touch(key)}
        error={error !== null}
        helperText={error ?? opts.help ?? HELP[key]}
        multiline={opts.multiline}
        minRows={opts.multiline ? 3 : undefined}
        type={opts.inputMode === "tel" ? "tel" : "text"}
        slotProps={{
          htmlInput: { inputMode: opts.inputMode, autoComplete: opts.autoComplete ?? "off" },
          input: opts.peso ? { startAdornment: <InputAdornment position="start">₱</InputAdornment> } : undefined,
        }}
      />
    );
  };

  const pickFile = (
    e: ChangeEvent<HTMLInputElement>,
    types: string[],
    wrongType: string,
    set: (file: File) => void,
    setError: (message: string | null) => void,
  ) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!file) return;
    if (!types.includes(file.type)) return setError(wrongType);
    if (file.size > MAX_FILE_BYTES) return setError("That file is larger than 10 MB. Choose a smaller one.");
    setError(null);
    set(file);
  };

  const employerError = errorOf("has_employer");
  const groundsError = errorOf("grounds");
  const certificateMessage = certificateError ?? errorOf("certificate");
  const signedCopyMessage = signedCopyError ?? errorOf("signedCopy");

  /** A required upload: the dashed add button, or once chosen the file with Replace. */
  const fileSlot = (slot: {
    id: Key;
    file: File | null;
    preview: ReactNode;
    types: string[];
    wrongType: string;
    addLabel: string;
    message: string | null;
    set: (file: File) => void;
    setError: (message: string | null) => void;
  }) => {
    const input = (
      <input
        type="file"
        hidden
        accept={slot.types.join(",")}
        onChange={(e) => pickFile(e, slot.types, slot.wrongType, slot.set, slot.setError)}
      />
    );
    return slot.file ? (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 1.25, border: "1px solid", borderColor: "primary.main", borderRadius: 1 }}>
        {slot.preview}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" noWrap>{slot.file.name}</Typography>
          <Typography variant="caption" color="text.secondary">{fileSize(slot.file.size)}</Typography>
        </Box>
        <Button component="label" size="small" disabled={sending} sx={{ textTransform: "none", minHeight: 44 }}>
          Replace
          {input}
        </Button>
      </Box>
    ) : (
      <Button
        id={`pb-${slot.id}`}
        component="label"
        variant="outlined"
        fullWidth
        disabled={sending}
        startIcon={<CloudUploadOutlinedIcon />}
        color={slot.message ? "error" : "primary"}
        sx={{ textTransform: "none", py: 3, borderStyle: "dashed", fontSize: 15 }}
      >
        {slot.addLabel}
        {input}
      </Button>
    );
  };
  const formData = buildFormData(draft);
  const claimed = GROUND_LABELS.filter((g) => draft.grounds[g.key]);

  const reviewSection = (title: string, target: number, rows: [string, string][]) => (
    <Box sx={{ display: "grid", gap: 0.5, pb: 1.5, borderBottom: 1, borderColor: "divider" }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
        <Button size="small" onClick={() => edit(target)} disabled={sending} sx={{ textTransform: "none", minHeight: 44 }}>
          Edit
        </Button>
      </Box>
      <Box component="dl" sx={{ m: 0, display: "grid", gap: 0.5 }}>
        {rows.map(([label, value]) => (
          <Box key={label}>
            <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );

  return (
    <Box ref={topRef} sx={{ display: "grid", gap: 2.5, scrollMarginTop: 16 }}>
      {lawyerCard}

      <Box sx={{ display: "grid", gap: 0.75 }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Step {step + 1} of {STEPS.length} · {STEPS[step].title}
          </Typography>
          {step < DOCUMENTS && (
            <ToggleButtonGroup
              size="small"
              exclusive
              value={lang}
              onChange={(_, v: Lang | null) => v && setLang(v)}
              aria-label="Language of the questions"
            >
              <ToggleButton value="en" sx={{ textTransform: "none", px: 1.25 }}>English</ToggleButton>
              <ToggleButton value="tl" sx={{ textTransform: "none", px: 1.25 }}>Tagalog</ToggleButton>
            </ToggleButtonGroup>
          )}
        </Box>
        <LinearProgress
          variant="determinate"
          value={((step + 1) / STEPS.length) * 100}
          aria-label={`Step ${step + 1} of ${STEPS.length}`}
          sx={{ height: 6, borderRadius: 3 }}
        />
      </Box>

      <Box>
        <Typography variant="h6" component="h3" sx={{ fontFamily: "inherit", fontWeight: 600 }}>{STEPS[step].title}</Typography>
        <Typography variant="body2" color="text.secondary">{STEPS[step].intro}</Typography>
      </Box>

      {alertOpen && problems.length > 0 && (
        <Alert severity="error" role="alert">
          Still needed on this step:
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {problems.map((p) => <li key={p.key}>{p.message}</li>)}
          </Box>
        </Alert>
      )}

      {step === 0 && (
        <>
          {field("full_name", {
            autoComplete: "name",
            help: profileName && draft.full_name === profileName
              ? "From your profile. Change it if your legal name is different."
              : "Your full legal name.",
          })}
          {field("city")}
          {field("residence", { autoComplete: "street-address" })}
          {field("contact_number", { inputMode: "tel", autoComplete: "tel" })}
        </>
      )}

      {step === 1 && (
        <>
          {field("sources_of_income")}
          <Box id="pb-has_employer" tabIndex={-1} sx={{ display: "grid", gap: 1, outline: "none" }}>
            <Typography sx={{ fontWeight: 600 }}>{lang === "tl" ? "May employer ka ba?" : "Do you work for an employer?"} *</Typography>
            <ToggleButtonGroup
              exclusive
              fullWidth
              disabled={sending}
              value={hasEmployer === null ? null : hasEmployer ? "yes" : "no"}
              onChange={(_, v: "yes" | "no" | null) => {
                if (!v) return;
                setHasEmployerAnswer(v === "yes");
                setDraft((d) => setHasEmployer(d, v === "yes"));
              }}
              aria-label="Do you work for an employer?"
            >
              <ToggleButton value="yes" sx={{ minHeight: 48, textTransform: "none", fontSize: 15 }}>{lang === "tl" ? "Oo" : "Yes"}</ToggleButton>
              <ToggleButton value="no" sx={{ minHeight: 48, textTransform: "none", fontSize: 15 }}>{lang === "tl" ? "Wala" : "No"}</ToggleButton>
            </ToggleButtonGroup>
            {employerError && <Typography variant="body2" color="error">{employerError}</Typography>}
            {hasEmployer === false && (
              <Typography variant="body2">Your declaration will say N/A for employer and position.</Typography>
            )}
          </Box>
          {hasEmployer && (
            <>
              {field("employer_name", { autoComplete: "organization" })}
              {field("position_in_employment", { required: false, autoComplete: "organization-title" })}
            </>
          )}
          {field("combined_monthly_family_income", { inputMode: "decimal", peso: true })}
        </>
      )}

      {step === 2 && (
        <>
          {field("legal_aid_services_sought", { multiline: true })}
          <Box id="pb-grounds" tabIndex={-1} sx={{ display: "grid", gap: 1, outline: "none" }}>
            <Box>
              <Typography sx={{ fontWeight: 600 }}>
                {lang === "tl" ? "Batayan ng aplikasyon" : "Which of these are true for you?"} *
              </Typography>
              <Typography variant="body2" color="text.secondary">Tick every one that is true. At least one.</Typography>
            </Box>
            {groundsError && <Typography variant="body2" color="error">{groundsError}</Typography>}
            {GROUND_LABELS.map((ground) => {
              const on = draft.grounds[ground.key];
              return (
                <Box
                  key={ground.key}
                  component="label"
                  sx={{
                    display: "flex", gap: 1, alignItems: "flex-start", p: 1.25, borderRadius: 1, cursor: "pointer",
                    border: "1px solid",
                    borderColor: on ? "primary.main" : groundsError ? "error.main" : "divider",
                    bgcolor: on ? "action.selected" : "transparent",
                  }}
                >
                  <Checkbox
                    checked={on}
                    disabled={sending}
                    onChange={(e) => setDraft((d) => ({ ...d, grounds: { ...d.grounds, [ground.key]: e.target.checked } }))}
                    sx={{ p: 0.5 }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{ground.summary[lang]}</Typography>
                    <Typography variant="body2">{ground[lang]}</Typography>
                  </Box>
                </Box>
              );
            })}
          </Box>
          {field("explanation_of_applicable_ground", { multiline: true })}
        </>
      )}

      {step === DOCUMENTS && (
        <>
          <Box sx={{ display: "grid", gap: 1 }}>
            <Typography sx={{ fontWeight: 600 }}>Certificate of Indigency *</Typography>
            {fileSlot({
              id: "certificate",
              file: certificate,
              preview: previewUrl && (
                <Box component="img" src={previewUrl} alt="Your certificate" sx={{ width: 56, height: 56, objectFit: "cover", borderRadius: 0.5, flex: "none" }} />
              ),
              types: CERTIFICATE_TYPES,
              wrongType: "That file isn't a photo. Choose a JPG or PNG.",
              addLabel: "Add a photo of your certificate",
              message: certificateMessage,
              set: setCertificate,
              setError: setCertificateError,
            })}
            <Typography variant="body2" color={certificateMessage ? "error" : "text.secondary"}>
              {certificateMessage ?? "From your barangay. A clear photo, JPG or PNG, up to 10 MB."}
            </Typography>
          </Box>

          <Box sx={{ display: "grid", gap: 1 }}>
            <Typography sx={{ fontWeight: 600 }}>Signed copy of your declaration *</Typography>
            {!signedCopy && (
              <Typography variant="body2">
                Download your declaration with your answers already filled in. Print it, sign it, have it
                notarised, then upload the signed copy.
              </Typography>
            )}
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: signedCopy ? "1fr" : "1fr 1fr" }, gap: 1 }}>
              {!signedCopy && (
                <Button
                  variant="outlined"
                  disabled={sending}
                  startIcon={<FileDownloadOutlinedIcon />}
                  onClick={() => onDownloadDeclaration(formData)}
                  sx={{ textTransform: "none", minHeight: 48 }}
                >
                  Download to sign
                </Button>
              )}
              {fileSlot({
                id: "signedCopy",
                file: signedCopy,
                preview: <DescriptionOutlinedIcon color="action" sx={{ fontSize: 40, flex: "none" }} />,
                types: SIGNED_COPY_TYPES,
                wrongType: "Upload the signed copy as a PDF, PNG or JPG.",
                addLabel: "Upload signed copy",
                message: signedCopyMessage,
                set: setSignedCopy,
                setError: setSignedCopyError,
              })}
            </Box>
            {signedCopy && (
              <Box>
                <Button
                  disabled={sending}
                  startIcon={<FileDownloadOutlinedIcon />}
                  onClick={() => onDownloadDeclaration(formData)}
                  sx={{ textTransform: "none", minHeight: 44 }}
                >
                  Download to sign again
                </Button>
              </Box>
            )}
            <Typography variant="body2" color={signedCopyMessage ? "error" : "text.secondary"}>
              {signedCopyMessage ?? "A PDF, or a photo as JPG or PNG, up to 10 MB."}
            </Typography>
          </Box>

          <Box sx={{ display: "grid", gap: 1 }}>
            <Typography sx={{ fontWeight: 600 }}>Other papers you can show (optional)</Typography>
            <Typography variant="body2" color="text.secondary">
              List any papers you can show, like payslips or a barangay clearance. You don't upload them here.
            </Typography>
            {draft.supporting_documents.map((doc, index) => (
              <Box key={index} sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                <TextField
                  fullWidth
                  size="small"
                  disabled={sending}
                  label={`Document ${index + 1}`}
                  value={doc}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      supporting_documents: d.supporting_documents.map((v, i) => (i === index ? e.target.value : v)),
                    }))
                  }
                />
                <IconButton
                  aria-label={`Remove document ${index + 1}`}
                  disabled={sending}
                  sx={{ width: 44, height: 44 }}
                  onClick={() =>
                    setDraft((d) => ({ ...d, supporting_documents: d.supporting_documents.filter((_, i) => i !== index) }))
                  }
                >
                  <DeleteOutlineIcon />
                </IconButton>
              </Box>
            ))}
            <Box>
              <Button
                startIcon={<AddIcon />}
                disabled={sending}
                onClick={() => setDraft((d) => ({ ...d, supporting_documents: [...d.supporting_documents, ""] }))}
                sx={{ textTransform: "none", minHeight: 44 }}
              >
                Add a document
              </Button>
            </Box>
          </Box>

        </>
      )}

      {step === REVIEW && (
        <>
          {reviewSection("About you", 0, [
            ["Name", formData.full_name as string],
            ["City", formData.city as string],
            ["Home address", formData.residence as string],
            ["Contact number", formData.contact_number as string],
          ])}
          {reviewSection("Income", 1, [
            ["Earns money from", formData.sources_of_income as string],
            [
              "Employer",
              hasEmployer
                ? [formData.employer_name, formData.position_in_employment].filter(Boolean).join(", ")
                : "No employer (N/A)",
            ],
            ["Monthly family income", formData.combined_monthly_family_income as string],
          ])}
          {reviewSection("Your case", 2, [
            ["Help needed", formData.legal_aid_services_sought as string],
            ["True for you", claimed.map((g) => g.summary.en).join("\n")],
            ["Your explanation", formData.explanation_of_applicable_ground as string],
          ])}
          {reviewSection("Documents", DOCUMENTS, [
            ["Certificate", certificate?.name ?? ""],
            ["Other papers", (formData.supporting_documents as string[]).join("\n") || "None"],
            ["Signed copy", signedCopy?.name ?? ""],
          ])}
          <Typography variant="body2" sx={{ p: 1.5, borderRadius: 1, bgcolor: "action.hover" }}>
            By sending, you declare that these answers are true and correct.
          </Typography>
        </>
      )}

      <Box
        sx={{
          display: "flex",
          gap: 1.5,
          pt: 1.5,
          ...(embedded && { position: "sticky", bottom: 0, zIndex: 3, bgcolor: "background.paper", pb: 2, borderTop: 1, borderColor: "divider" }),
        }}
      >
        <Button variant="outlined" onClick={back} disabled={sending} sx={{ flex: 1, minHeight: 48, textTransform: "none", fontWeight: 600 }}>
          Back
        </Button>
        <Button
          variant="contained"
          disableElevation
          onClick={next}
          disabled={sending}
          sx={{ flex: 2, minHeight: 48, textTransform: "none", fontWeight: 600 }}
        >
          {step === REVIEW ? (
            sending ? (
              <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
                <CircularProgress size={18} color="inherit" />
                Sending…
              </Box>
            ) : (
              "Send request"
            )
          ) : (
            "Next"
          )}
        </Button>
      </Box>
    </Box>
  );
}
