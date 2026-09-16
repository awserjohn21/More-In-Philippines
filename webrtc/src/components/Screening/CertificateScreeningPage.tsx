import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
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
import { rankRelays } from "../Utils/relayScoring";
import { getAiDisplayCompact } from "./aiClassificationDisplay";
import { extractApiError } from "../Utils/apiClient";
import { createScreeningSubmission, fetchLawyers, listScreeningSubmissions, uploadScreeningImage } from "./screeningApi";
import { displayNameFromMetadata, shortNpub } from "../Utils/npubDisplay";
import QualifiedBeneficiaryForm from "./QualifiedBeneficiaryForm";
import {
  buildFormData,
  hasClaimedGround,
  EMPTY_DECLARATION,
  type DeclarationDraft,
} from "./declarationForm";
import { LawyerOption, ScreeningSubmission } from "./types";

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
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

/** Maps Bootstrap badge variant string (from getAiDisplayCompact) to MUI Chip color. */
function toChipColor(variant: string): "default" | "warning" | "success" | "error" {
  if (variant === "success") return "success";
  if (variant === "warning") return "warning";
  if (variant === "danger") return "error";
  return "default";
}

/** Client page for submitting Certificate of Indigency images and viewing review status. */
export default function CertificateScreeningPage() {
  const [lawyerId, setLawyerId] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [declaration, setDeclaration] = useState<DeclarationDraft>(EMPTY_DECLARATION);
  const [uploading, setUploading] = useState<boolean>(false);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [submissions, setSubmissions] = useState<ScreeningSubmission[]>([]);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [loadingLawyers, setLoadingLawyers] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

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

        // Phase B: Enrich with Nostr kind-0 metadata progressively
        const pool = new SimplePool();
        const relays = [
          "wss://relay.damus.io",
          "wss://eden.nostr.land",
          "wss://nos.lol",
          "wss://nostr.wine",
          "wss://nostr.bitcoiner.social",
          "wss://feeds.nostr.band",
          "wss://relay.snort.social",
          "wss://nostr.oxtr.dev",
          "wss://purplerelay.com",
        ];

        try {
          // Convert npubs to hex pubkeys for querying
          const authors = data
            .map((lawyer) => {
              try {
                const { type, data: pubkey } = nip19.decode(lawyer.npub);
                return type === "npub" ? pubkey : null;
              } catch (error) {
                console.error("[CertificateScreeningPage] Error decoding npub:", lawyer.npub, error);
                return null;
              }
            })
            .filter((pubkey) => pubkey !== null) as string[];

          if (authors.length === 0) {
            pool.close(relays);
            return;
          }

          // Query all user profiles at once, from the fastest reachable relays
          // (a dead relay in `relays` scores Infinity and is dropped).
          const rankedRelays = await rankRelays(pool, relays);
          const sub = pool.subscribeMany(rankedRelays, { kinds: [0], authors }, {
            onevent: (metaEvent) => {
              try {
                const meta = JSON.parse(metaEvent.content);

                // Find the corresponding lawyer by matching pubkey
                const matchingLawyer = data.find((lawyer) => {
                  try {
                    const { data: pubkey } = nip19.decode(lawyer.npub);
                    return pubkey === metaEvent.pubkey;
                  } catch {
                    return false;
                  }
                });

                if (matchingLawyer) {
                  setLawyers((prevLawyers) =>
                    prevLawyers.map((lawyer) => {
                      if (lawyer.id === matchingLawyer.id) {
                        return {
                          ...lawyer,
                          // Was `meta.displayName || ...`, which misses `display_name` and
                          // `DisplayName` — so every extension-signed profile fell through to
                          // the npub fallback below.
                          name: displayNameFromMetadata(meta) ?? undefined,
                          picture: meta.picture || undefined,
                        };
                      }
                      return lawyer;
                    })
                  );
                }
              } catch (error) {
                console.error("[CertificateScreeningPage] Error parsing metadata:", error);
              }
            },
            oneose: () => {
              sub.close();
            },
          });

          // Auto-close subscription and pool after timeout
          setTimeout(() => {
            sub.close();
            pool.close(rankedRelays);
          }, 10000);
        } catch (error) {
          console.error("[CertificateScreeningPage] Error fetching Nostr profiles:", error);
          pool.close(relays);
        }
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

    if (!declaration.full_name.trim()) {
      showAlert("Please give your full name on the declaration.", "warning");
      return;
    }
    // §3 is the whole point of the instrument: it is the ground being applied for. A
    // declaration with every box unticked claims nothing, so it is rejected here rather than
    // reaching a reviewer who would have to decline it for the same reason.
    if (!hasClaimedGround(declaration)) {
      showAlert("Select at least one ground in section 3.", "warning");
      return;
    }

    try {
      setUploading(true);
      setError(null);

      const certificateKey = await uploadScreeningImage(file);
      const created = await createScreeningSubmission({
        lawyer_id: parsedLawyerId,
        certificate_key: certificateKey,
        note: note.trim() || undefined,
        form_data: buildFormData(declaration),
      });

      setSubmissions((prev) => [created, ...prev]);
      setFile(null);
      setNote("");
      setLawyerId("");
      setDeclaration(EMPTY_DECLARATION);
      showAlert("Certificate submitted. Status is now Pending review.", "success");
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to submit screening request:", err);
    } finally {
      setUploading(false);
    }
  };

  const navigate = useNavigate();
  const location = useLocation();
  const pendingCount = submissions.filter((submission) => submission.status === "pending").length;

  useEffect(() => {
     const preselected = (location.state as { lawyer?: { id: string | number } } | null)?.lawyer;
     if (preselected?.id != null) {
       setLawyerId(String(preselected.id));
     }
     // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

  return (
    <Box sx={{ maxWidth: 1100, mx: "auto", px: { xs: 2, md: 4 }, py: 5 }}>

      {/* Back button + page header */}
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
        Certificate of Indigency Screening
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 4 }}>
        Upload a clear image of your Barangay-issued Certificate of Indigency. Submissions stay in
        pending review until a lawyer validates them.
      </Typography>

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
              />

              <Divider sx={{ my: 3 }} />

              {/* Group 1: Lawyer assignment (Hick's Law — one decision at a time) */}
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
                    justifyContent: "flex-start",
                    textTransform: "none",
                    py: 1.5,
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
                      border: "1px solid",
                      borderColor: "divider",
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
            </form>
          </CardContent>
        </Card>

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

                      {/* AI analysis result */}
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                          AI:
                        </Typography>

                        {(!submission.processing_state ||
                          submission.processing_state === "queued") && (
                          <Chip label="Queued" size="small" />
                        )}

                        {submission.processing_state === "running" && (
                          <Chip
                            label="Analysing…"
                            size="small"
                            icon={<CircularProgress size={10} color="inherit" />}
                          />
                        )}

                        {submission.processing_state === "completed" &&
                          submission.classification_label &&
                          (() => {
                            const { variant, message } = getAiDisplayCompact(
                              submission.classification_label,
                              submission.classification_confidence
                            );
                            return (
                              <Chip
                                label={message}
                                size="small"
                                color={toChipColor(variant)}
                                sx={{ fontWeight: 500 }}
                              />
                            );
                          })()}

                        {submission.processing_state === "failed" && (
                          <Chip label="AI check failed" size="small" color="error" />
                        )}
                      </Box>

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
