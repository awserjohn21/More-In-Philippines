import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { isCountryMismatch } from "../Utils/countryChoice";
import { useLocation } from "react-router-dom";
import { useAppNavigate, useIsEmbedded } from "../../hooks/useAppNavigate";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  TextField,
  Typography,
} from "@mui/material";
import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import { showAlert } from "../Utils/AlertContext";
import { extractApiError } from "../Utils/apiClient";
import { createScreeningSubmission, fetchLawyers, listScreeningSubmissions, uploadScreeningImage } from "./screeningApi";
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { displayNameFromMetadata, shortNpub } from "../Utils/npubDisplay";
import { usePageTitle } from "../Chat/unreadTitle";
import QualifiedBeneficiaryForm from "./QualifiedBeneficiaryForm";
import CountryChooser from "./CountryChooser";
import ProBonoRequestForm from "./ProBonoRequestForm";
import { InitialsAvatar } from "../Utils/LawyerPrimitives";
import { checkLocation, getAccountCountry } from "../Utils/accountCountry";
import { renderAnnexB, annexBFileName } from "./annexB";
import { downloadBlob } from "../Utils/downloadFile";
import {
  buildFormData,
  hasClaimedGround,
  missingRequiredFields,
  REQUIRED_FIELDS,
  EMPTY_DECLARATION,
  type DeclarationDraft,
} from "./declarationForm";
import { LawyerOption, ScreeningSubmission } from "./types";

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
/** The signed declaration comes back from a scanner as often as from a phone camera. */
const SIGNED_DECLARATION_TYPES = ["application/pdf", "image/png", "image/jpeg"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

// ── Lawyer Avatar helpers ─────────────────────────────────────────────────────

const AVATAR_PALETTE = ["#1e3a5f", "#0f766e", "#6d28d9", "#b45309", "#be123c", "#0369a1", "#15803d"];

/** Deterministic background color from a name string (Von Restorff — each avatar looks intentional). */
function nameToAvatarBg(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (name.charCodeAt(i) + ((h << 5) - h)) | 0;
  return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
}

/** Up to 2 uppercase initials from a display name. */
function nameToInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.slice(0, 2).map(p => p[0].toUpperCase()).join("");
}

/** Display label for a lawyer — resolved name or truncated npub. */
function lawyerLabel(lawyer: { name?: string; npub: string }): string {
  // Shared fallback: this used to carry its own third copy of the truncation, with different
  // lengths and an ASCII "..." where everywhere else uses "…".
  return lawyer.name || shortNpub(lawyer.npub);
}

/** Client page for submitting Certificate of Indigency images and viewing review status. */
export default function CertificateScreeningPage() {
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();
  const [lawyerId, setLawyerId] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [declaration, setDeclaration] = useState<DeclarationDraft>(EMPTY_DECLARATION);
  /** The printed declaration, signed (and notarised where required), scanned back. */
  const [signedDeclaration, setSignedDeclaration] = useState<File | null>(null);
  /** Populated on the first blocked submit — the form is not pre-reddened on open. */
  const [missingFields, setMissingFields] = useState<(keyof DeclarationDraft | "grounds")[]>([]);
  const [uploading, setUploading] = useState<boolean>(false);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [submissions, setSubmissions] = useState<ScreeningSubmission[]>([]);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [loadingLawyers, setLoadingLawyers] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  /** The account's country: undefined while loading, null when never chosen. */
  const [country, setCountry] = useState<string | null | undefined>(undefined);
  const [choosingCountry, setChoosingCountry] = useState(false);
  usePageTitle(country && country !== "PH" ? "Request Pro Bono" : "Certificate of Indigency Screening");

  const loadCountry = () =>
    getAccountCountry()
      .then(setCountry)
      .catch((err) => {
        console.error("[CertificateScreeningPage] failed to load country:", err);
        setCountry(null);
      });

  useEffect(() => {
    void loadCountry();
  }, []);

  const previewUrl = useMemo(() => {
    if (!file) return null;
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const loadSubmissions = async () => {
    try {
      setLoadingList(true);
      const data = await listScreeningSubmissions("client");
      setSubmissions(data);
      setError(null);
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to load submissions:", err);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    const loadAndEnrichLawyers = async () => {
      try {
        // Phase A: Fetch and display raw lawyer data immediately
        const data = await fetchLawyers();
        setLawyers(data);
        setLoadingLawyers(false);

        // Phase B: resolve display names through the shared cached reader.
        //
        // This used to open its own SimplePool against nine hardcoded relays. Two problems
        // with that: the list had no overlap guarantee with the relays the app actually
        // publishes to, which is the documented cause of "profile updated but didn't show";
        // and it bypassed the profile cache, so every visit paid a fresh relay round trip and
        // showed raw npubs until it landed.
        //
        // `fetchMetadata` uses the user's configured relays and caches per pubkey, so a name
        // resolved anywhere in the app — dashboard, booking, chat — is already here. Still
        // per-lawyer and progressive, so one slow profile never holds up the rest.
        await Promise.all(
          data.map(async (lawyer) => {
            const hex = convertToHex(lawyer.npub);
            if (!hex) return;
            try {
              const meta = await fetchMetadata(hex);
              const resolved = displayNameFromMetadata(meta);
              if (!resolved && !meta?.picture) return;
              setLawyers((prev) =>
                prev.map((l) =>
                  l.id === lawyer.id
                    ? { ...l, name: resolved ?? l.name, picture: meta?.picture || l.picture }
                    : l,
                ),
              );
            } catch {
              // Leave the npub fallback in place; one unreachable profile is not an error.
            }
          }),
        );
      } catch (err) {
        console.error("[CertificateScreeningPage] failed to load lawyers:", err);
        setLoadingLawyers(false);
      }
    };

    loadAndEnrichLawyers();
  }, []);

  useEffect(() => {
    loadSubmissions();
    const interval = window.setInterval(() => {
      void loadSubmissions();
    }, 30000);

    return () => window.clearInterval(interval);
  }, []);

  const onSelectFile = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    if (!selected) {
      setFile(null);
      return;
    }

    if (!ALLOWED_TYPES.includes(selected.type)) {
      showAlert("Only JPG and PNG files are allowed for now.", "warning");
      setFile(null);
      event.target.value = "";
      return;
    }

    if (selected.size > MAX_FILE_BYTES) {
      showAlert("File is too large. Maximum size is 10 MB.", "warning");
      setFile(null);
      event.target.value = "";
      return;
    }

    setFile(selected);
  };

  /**
   * The declaration as the paper instrument, pre-filled from what was submitted.
   *
   * §6 is a signature and §7 a notary's jurat — neither can be executed in a web form. Rather
   * than deciding whether an in-app declaration stands in for the notarised one, this hands
   * back the form already filled, so whatever notarisation turns out to be required can still
   * happen to it. Only the signing is left in pen.
   *
   * `EMPTY_DECLARATION` as the base so a submission made before a field existed still renders
   * every row, as a blank rather than as a gap.
   */
  const downloadDeclaration = async (formData: unknown) => {
    const draft = { ...EMPTY_DECLARATION, ...(formData as Partial<DeclarationDraft> ?? {}) };
    // Loaded on demand: pdfDocument is the only module that pulls in jspdf, which is ESM and
    // large, and this page must not carry it just to render a list.
    const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
    const doc = renderAnnexB(createPdfDoc(), draft);
    downloadBlob(pdfToBlob(doc), annexBFileName(draft.full_name));
  };

  // The phone shows the result in its own sheet, saying what happens next; Done there leaves a
  // short toast on the list.
  const showPendingInSheet = () =>
    navigate("/booking-done", {
      state: {
        title: "Request sent",
        message: `${chosenLawyer ? `Atty. ${lawyerLabel(chosenLawyer)}` : "The lawyer"} will review it. You'll get a notification with the answer.\n\nIf it's approved, you choose a time then. Your request stays in Consultations until it's booked.`,
        notice: "Request sent.",
      },
    });

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!file) {
      showAlert("Please upload a Certificate of Indigency image.", "warning");
      return;
    }

    const parsedLawyerId = Number(lawyerId);
    if (!parsedLawyerId || Number.isNaN(parsedLawyerId)) {
      showAlert("Please provide a valid Lawyer ID.", "warning");
      return;
    }

    // §3 is the whole point of the instrument: it is the ground being applied for. A
    // declaration with every box unticked claims nothing, so it is rejected here rather than
    // reaching a reviewer who would have to decline it for the same reason.
    const missing: (keyof DeclarationDraft | "grounds")[] = [...missingRequiredFields(declaration)];
    if (!hasClaimedGround(declaration)) missing.push("grounds");
    if (missing.length > 0) {
      setMissingFields(missing);
      // Named, not counted: "8 fields are required" makes the client hunt for them, and the
      // form is long enough that the marked fields may be off screen.
      const labels = REQUIRED_FIELDS.filter((f) => missing.includes(f.key)).map((f) => f.label);
      if (missing.includes("grounds")) labels.push("at least one ground in section 3");
      showAlert(`Your declaration still needs: ${labels.join(", ")}.`, "warning");
      return;
    }
    setMissingFields([]);

    try {
      setUploading(true);
      setError(null);

      const certificateKey = await uploadScreeningImage(file);
      // Uploaded only if they have one: the signed copy legitimately lags the application by
      // however long printing, signing and notarising takes.
      const signedKey = signedDeclaration ? await uploadScreeningImage(signedDeclaration) : undefined;
      const created = await createScreeningSubmission({
        lawyer_id: parsedLawyerId,
        certificate_key: certificateKey,
        note: note.trim() || undefined,
        form_data: buildFormData(declaration, signedKey),
        signed_declaration_key: signedKey,
        location_check: await checkLocation(),
      });

      setSubmissions((prev) => [created, ...prev]);
      setFile(null);
      setNote("");
      setLawyerId("");
      setDeclaration(EMPTY_DECLARATION);
      setSignedDeclaration(null);
      // In the phone app the sheet says it; a toast on top repeated the same sentence.
      if (embedded) showPendingInSheet();
      else showAlert("Certificate submitted. Status is now Pending review.", "success");
    } catch (err) {
      const message = extractApiError(err);
      // The country changed elsewhere since this page loaded: show the form it now needs.
      if (isCountryMismatch(message)) {
        void loadCountry();
        showAlert("Your country was changed elsewhere, so this form was updated to match it. Please check it and send again.", "warning");
        return;
      }
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to submit screening request:", err);
    } finally {
      setUploading(false);
    }
  };

  const location = useLocation();
  const chosenLawyer = lawyers.find((l) => String(l.id) === lawyerId);
  const pendingCount = submissions.filter((submission) => submission.status === "pending").length;

  useEffect(() => {
     const preselected = (location.state as { lawyer?: { id: string | number } } | null)?.lawyer;
     if (preselected?.id != null) {
       setLawyerId(String(preselected.id));
     }
     // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

  return (
    <Box sx={{ maxWidth: 1100, mx: "auto", px: { xs: 2, md: 4 }, py: embedded ? 2 : 5 }}>

      {/* Back button + page header; in the embed the sheet around this page has both. */}
      {!embedded && <>
      <Button
        variant="text"
        size="small"
        startIcon={<ArrowBackOutlinedIcon />}
        onClick={() => navigate("/home")}
        sx={{ mb: 1.5, textTransform: "none", fontWeight: 600, pl: 0, "&:hover": { bgcolor: "action.hover" } }}
      >
        Back to Home
      </Button>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, color: "text.primary" }}>
        {country && country !== "PH" ? "Request Pro Bono" : "Certificate of Indigency Screening"}
      </Typography>
      </>}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 4 }}>
        {country && country !== "PH"
          ? "Tell the lawyer why you are asking. Requests stay pending until the lawyer grants or declines them."
          : "Upload a clear image of your Barangay-issued Certificate of Indigency. Submissions stay in pending review until a lawyer validates them."}
        {country === "PH" && !choosingCountry && (
          <Button size="small" onClick={() => setChoosingCountry(true)} sx={{ textTransform: "none", ml: 1 }}>
            Not in the Philippines?
          </Button>
        )}
      </Typography>

      {embedded && chosenLawyer && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, p: 1.5, mb: 2, borderRadius: 1, bgcolor: "action.hover" }}>
          <InitialsAvatar name={lawyerLabel(chosenLawyer)} size={38} src={chosenLawyer.picture} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary">Applying to</Typography>
            <Typography sx={{ fontWeight: 600 }} noWrap>{lawyerLabel(chosenLawyer)}</Typography>
          </Box>
          <Button size="small" onClick={() => setLawyerId("")} sx={{ minHeight: 44 }}>Change</Button>
        </Box>
      )}

      {/* Two-column grid — matches original lg={7}+lg={5} proportion */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", lg: "7fr 5fr" },
          gap: 3,
          alignItems: "start",
        }}
      >
        {/* ── LEFT: Submission form (Law of Proximity — grouped field sets) ── */}
        {country === undefined ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress size={28} />
          </Box>
        ) : country === null || choosingCountry ? (
          <CountryChooser
            initial={country}
            onChosen={(chosen) => {
              setCountry(chosen);
              setChoosingCountry(false);
            }}
          />
        ) : country !== "PH" ? (
          <ProBonoRequestForm
            country={country}
            lawyers={lawyers}
            loadingLawyers={loadingLawyers}
            initialLawyerId={lawyerId}
            onChangeCountry={() => setChoosingCountry(true)}
            onSubmitted={(created) => {
              setSubmissions((prev) => [created, ...prev]);
              if (embedded) showPendingInSheet();
            }}
            onCountryMismatch={() => void loadCountry()}
          />
        ) : (
        <Card
          elevation={0}
          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2 }}
        >
          <CardContent sx={{ p: 3 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
              New Submission
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              Fill in the fields below. Required: lawyer assignment and a certificate image.
            </Typography>

            <form onSubmit={onSubmit}>
              {/* The declaration comes first: it is the substance of the application, and the
                  certificate below is the evidence supporting it. Filling it in-app replaces
                  the download/notarise/scan round trip the pro-bono modal still asks for. */}
              <QualifiedBeneficiaryForm
                value={declaration}
                onChange={setDeclaration}
                disabled={uploading}
                missing={missingFields as (keyof DeclarationDraft)[]}
              />

              <Divider sx={{ my: 3 }} />

              {/* Print-and-sign step. The form above captures the substance; §6 is a
                  signature and §7 a notary's jurat, neither of which a web form can execute.
                  So the answers are typed once, printed already filled in, signed by hand and
                  scanned back — rather than deciding here whether an in-app declaration
                  stands in for the notarised instrument. */}
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                Sign your declaration
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Download your declaration with the answers above already filled in, print and
                sign it, have it notarised if you are in the Philippines, then upload the
                signed copy. You can submit without it and add it later.
              </Typography>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center", mb: 3 }}>
                <Button
                  variant="outlined"
                  disabled={uploading}
                  onClick={() => void downloadDeclaration(buildFormData(declaration))}
                >
                  Download to sign
                </Button>
                <Button component="label" variant="outlined" disabled={uploading}>
                  {signedDeclaration ? "Change signed copy" : "Upload signed copy"}
                  <input
                    type="file"
                    hidden
                    accept="application/pdf,image/png,image/jpeg"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      e.target.value = "";
                      if (!picked) return;
                      if (!SIGNED_DECLARATION_TYPES.includes(picked.type)) {
                        showAlert("Upload the signed declaration as a PDF, PNG or JPEG.", "warning");
                        return;
                      }
                      if (picked.size > MAX_FILE_BYTES) {
                        showAlert("That file is too large. The limit is 10 MB.", "warning");
                        return;
                      }
                      setSignedDeclaration(picked);
                    }}
                  />
                </Button>
                {signedDeclaration && (
                  <Typography variant="caption" color="text.secondary">
                    {signedDeclaration.name}
                  </Typography>
                )}
              </Box>

              <Divider sx={{ my: 3 }} />

              {/* Group 1: Lawyer assignment (Hick's Law — one decision at a time) */}
              {!(embedded && chosenLawyer) && (
              <FormControl fullWidth sx={{ mb: 3 }} disabled={uploading}>
                <InputLabel id="lawyer-select-label">Assign to Lawyer</InputLabel>
                {loadingLawyers ? (
                  // Tesler's Law — system handles fetch, user just waits with a clear indicator
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 1.5, px: 1.75 }}>
                    <CircularProgress size={16} />
                    <Typography variant="body2" color="text.secondary">
                      Loading lawyers…
                    </Typography>
                  </Box>
                ) : (
                  <Select
                    labelId="lawyer-select-label"
                    label="Assign to Lawyer"
                    value={lawyerId}
                    onChange={(e) => setLawyerId(e.target.value)}
                    // renderValue: closed/selected state also shows Avatar + name (Jakob's Law)
                    renderValue={(value) => {
                      if (!value) return <em>Select a lawyer</em>;
                      const found = lawyers.find(l => String(l.id) === String(value));
                      if (!found) return String(value);
                      const label = lawyerLabel(found);
                      return (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <Avatar
                            src={found.picture || undefined}
                            sx={{ width: 28, height: 28, fontSize: "0.7rem", bgcolor: nameToAvatarBg(label) }}
                          >
                            {nameToInitials(label)}
                          </Avatar>
                          <Typography variant="body2">{label}</Typography>
                        </Box>
                      );
                    }}
                  >
                    <MenuItem value="">
                      <em>Select a lawyer</em>
                    </MenuItem>
                    {lawyers.map((lawyer) => {
                      const label = lawyerLabel(lawyer);
                      return (
                        // value is string to match lawyerId state (string); fixes number/string mismatch
                        <MenuItem key={lawyer.id} value={String(lawyer.id)}>
                          {/* Law of Proximity — avatar and name tight; gap smaller than row spacing */}
                          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                            <Avatar
                              src={lawyer.picture || undefined}
                              sx={{ width: 32, height: 32, fontSize: "0.75rem", bgcolor: nameToAvatarBg(label) }}
                            >
                              {nameToInitials(label)}
                            </Avatar>
                            <Typography variant="body2">{label}</Typography>
                          </Box>
                        </MenuItem>
                      );
                    })}
                  </Select>
                )}
              </FormControl>
              )}

              {/* Group 2: Certificate image + preview (Law of Proximity — upload and preview share Box) */}
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
                  Certificate Image{" "}
                  <Typography component="span" variant="caption" color="text.secondary">
                    (JPG or PNG, max 10 MB)
                  </Typography>
                </Typography>

                {/* Fitts's Law — large touch target for the primary upload action */}
                <Button
                  component="label"
                  variant="outlined"
                  startIcon={<CloudUploadOutlinedIcon />}
                  disabled={uploading}
                  fullWidth
                  sx={{
                    justifyContent: embedded ? "center" : "flex-start",
                    textTransform: "none",
                    py: embedded ? 3 : 1.5,
                    borderStyle: "dashed",
                    color: file ? "text.primary" : "text.secondary",
                    borderColor: file ? "primary.main" : "divider",
                  }}
                >
                  {file ? file.name : "Choose file…"}
                  {/* Hidden native input — keeps onSelectFile handler untouched */}
                  <input
                    type="file"
                    hidden
                    accept="image/png,image/jpeg"
                    onChange={onSelectFile}
                  />
                </Button>

                {/* Preview appears inline immediately after selection */}
                {previewUrl && (
                  <Box
                    sx={{
                      mt: 2,
                      borderRadius: 1,
                      overflow: "hidden",
                      ...(!embedded && { border: "1px solid", borderColor: "divider" }),
                    }}
                  >
                    <img
                      src={previewUrl}
                      alt="Certificate preview"
                      style={{
                        width: "100%",
                        maxHeight: 320,
                        objectFit: "contain",
                        display: "block",
                      }}
                    />
                  </Box>
                )}
              </Box>

              {/* Group 3: Optional reviewer note (Miller's Law — 3 groups total, well under limit) */}
              <TextField
                label="Notes for reviewer (optional)"
                multiline
                rows={3}
                fullWidth
                value={note}
                disabled={uploading}
                onChange={(e) => setNote(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 500 } }}
                placeholder="Add any context that can help the lawyer review this document."
                helperText={`${note.length}/500`}
                sx={{ mb: 3 }}
              />

              {error && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  {error}
                </Alert>
              )}

              {/* Fitts's Law — full-width primary button, anchored directly below last field */}
              <Box sx={embedded ? { position: "sticky", bottom: 0, zIndex: 3, bgcolor: "background.paper", pt: 1.5, pb: 2, borderTop: 1, borderColor: "divider" } : undefined}>
              <Button
                type="submit"
                variant="contained"
                fullWidth
                disabled={!file || uploading}
                size="large"
                disableElevation
                sx={{
                  textTransform: "none",
                  fontWeight: 600,
                  py: 1.5,
                  bgcolor: "primary.main",
                }}
              >
                {uploading ? (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <CircularProgress size={18} color="inherit" />
                    Submitting…
                  </Box>
                ) : (
                  "Submit for Screening"
                )}
              </Button>
              </Box>
            </form>
          </CardContent>
        </Card>
        )}

        {/* ── RIGHT: Submission history (Peak-End Rule — most polished section) ── */}
        <Card
          elevation={0}
          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2 }}
        >
          <CardContent sx={{ p: 3 }}>
            {/* Serial Position Effect — count badge at top for immediate awareness */}
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                mb: 2,
              }}
            >
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Your Submissions
              </Typography>
              {pendingCount > 0 && (
                <Chip
                  label={`${pendingCount} pending`}
                  color="warning"
                  size="small"
                  sx={{ fontWeight: 600 }}
                />
              )}
            </Box>

            {loadingList ? (
              // LinearProgress for list load — non-intrusive, inline with content area
              <Box>
                <LinearProgress sx={{ mb: 1, borderRadius: 1 }} />
                <Typography variant="caption" color="text.secondary">
                  Loading submissions…
                </Typography>
              </Box>
            ) : submissions.length === 0 ? (
              <Alert severity="info" sx={{ borderRadius: 1.5 }}>
                No submissions yet.
              </Alert>
            ) : (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                {submissions.map((submission) => {
                  // Status → MUI color token mapping
                  const statusColor =
                    submission.status === "approved"
                      ? "success"
                      : submission.status === "pending"
                      ? "warning"
                      : "error";

                  return (
                    <Paper
                      key={submission.id}
                      variant="outlined"
                      sx={{ p: 2, borderRadius: 1.5 }}
                    >
                      {/* Von Restorff Effect — status Chip is the most visually distinct element */}
                      <Box
                        sx={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          mb: 1,
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          Submission #{submission.id}
                        </Typography>
                        <Chip
                          label={submission.status}
                          color={statusColor as "success" | "warning" | "error"}
                          size="small"
                          sx={{ textTransform: "capitalize", fontWeight: 600 }}
                        />
                      </Box>

                      {submission.form_data != null && (
                        <Button
                          size="small"
                          variant="outlined"
                          sx={{ mb: 1 }}
                          onClick={() => void downloadDeclaration(submission.form_data)}
                          aria-label={`Download the signed declaration form for submission #${submission.id}`}
                        >
                          Download to sign
                        </Button>
                      )}

                      {/* Secondary metadata — less prominent (Serial Position Effect) */}
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        Lawyer ID: {submission.lawyer_id}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block", mb: 1 }}
                      >
                        {new Date(submission.created_at).toLocaleString()}
                      </Typography>

                      {/* Reviewer notes — progressive disclosure, only shown when present */}
                      {submission.reviewer_notes && (
                        <Alert severity="info" sx={{ mt: 1.5, py: 0.5, borderRadius: 1 }}>
                          <Typography variant="caption">
                            Reviewer note: {submission.reviewer_notes}
                          </Typography>
                        </Alert>
                      )}
                    </Paper>
                  );
                })}
              </Box>
            )}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}
