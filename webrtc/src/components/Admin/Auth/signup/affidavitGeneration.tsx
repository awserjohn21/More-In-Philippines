import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { jsPDF } from "jspdf";
import {
    Box, Typography, Button, Stack, LinearProgress,
    TextField, CircularProgress, Alert, AlertTitle, Divider, Fade,
    Stepper, Step, StepLabel, Card, CardContent, Autocomplete,
} from "@mui/material";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import DownloadIcon from "@mui/icons-material/Download";
import PrintIcon from "@mui/icons-material/Print";
import DescriptionIcon from "@mui/icons-material/Description";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import PersonIcon from "@mui/icons-material/Person";
import VideocamIcon from "@mui/icons-material/Videocam";
import FlashOnIcon from "@mui/icons-material/FlashOn";
import Brightness7Icon from "@mui/icons-material/Brightness7";
import { keyframes } from "@mui/system";
import axios from "axios";
import { API_URL } from "../../../../config/api";

import { SignupProps } from "../../../Props/SignupProps";

import { COUNTRIES, CountryOption } from "../../../Utils/countries";
import { useAffidavitState, useIdState } from "../../../States/AuthStates";
import { uploadAffidavitFile } from "../../../Screening/affidavitApi";
import { extractApiError } from "../../../Utils/apiClient";
import { compressImage, IMAGE_LIMITS } from "../../../Utils/imageUtils";
import { useLivenessChallenge, cameraErrorMessages } from "../../../Utils/livenessChallenge";
import LivenessFlashOverlay from "../../../Utils/LivenessFlashOverlay";
import { Camera } from "react-camera-pro";

type Phase = "form" | "generating" | "preview" | "liveness" | "upload" | "submitting";

interface AffidavitGenerationProps extends SignupProps {
    /** "generate-only" stops after the preview screen (download/print, no
     * liveness/upload/submission) — for a lawyer who just wants the document
     * to take and get notarized. "submit" (default) continues on to liveness,
     * upload, and submission, as this component always did before. */
    mode?: "generate-only" | "submit";
    /** Called instead of advancing to "liveness" when mode is "generate-only". */
    onFinish?: () => void;
}

const float = keyframes`
  0%, 100% { transform: translateY(0); }
  50%       { transform: translateY(-6px); }
`;

const pulse = keyframes`
  0%   { box-shadow: 0 0 0 0 rgba(25,118,210,0.4); }
  70%  { box-shadow: 0 0 0 16px rgba(25,118,210,0); }
  100% { box-shadow: 0 0 0 0 rgba(25,118,210,0); }
`;

const genStages = [
    { label: "Composing document structure...", progress: 18 },
    { label: "Placing your ID card...",       progress: 52 },
    { label: "Applying notarial layout...",     progress: 79 },
    { label: "Finalizing PDF...",               progress: 94 },
];

const AffidavitGeneration = ({ onNext, onPrev, mode = "submit", onFinish }: AffidavitGenerationProps) => {
    const { formData, setFormData } = useAffidavitState((state) => state);
    const { setFormData: setIdFormData } = useIdState((state) => state);
    const [searchParams] = useSearchParams();

    // Submit mode skips form/generating/preview entirely — a lawyer submitting
    // already has a notarized document in hand, generated (or not) in a separate,
    // earlier session; there's nothing here for them to fill in or regenerate.
    // It starts at "upload" (not "liveness") — the scan goes up first, then the
    // liveness/face capture happens right after, immediately before handing off
    // to the outer Face Verification step.
    const [phase, setPhase] = useState<Phase>(mode === "generate-only" ? "form" : "upload");
    const [pdfBlobUrl, setPdfBlobUrl] = useState<string>("");
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [error, setError] = useState("");
    const [liveCheckSaveError, setLiveCheckSaveError] = useState(false);

    const liveness = useLivenessChallenge();
    const [genStageIdx, setGenStageIdx] = useState(0);
    const [genProgress, setGenProgress] = useState(0);
    const [genDone, setGenDone] = useState(false);

    useEffect(() => {
        const urlNpub = searchParams.get("npub");
        if (urlNpub && !formData.npub) {
            setFormData("npub", urlNpub);
        }
    }, []);

    // Re-derive the scan File on mount if the store already has one (e.g. the lawyer
    // picked a file, went Back to the ID step, then forward again — this component
    // remounts, so uploadFile resets to null, but formData.uploadedAffidavit survives
    // in Zustand). Without this, the preview shows a file is selected while Submit
    // stays disabled, forcing a re-pick of a file that was already correctly chosen.
    // Same fetch(dataUrl) -> Blob technique handleSubmit already uses for the ID photo.
    useEffect(() => {
        if (phase !== "upload" || uploadFile || !formData.uploadedAffidavit) return;
        let cancelled = false;

        fetch(formData.uploadedAffidavit)
            .then((r) => r.blob())
            .then((blob) => {
                if (cancelled) return;
                const ext = blob.type === "image/png" ? "png" : "jpg";
                setUploadFile(new File([blob], `affidavit_scan.${ext}`, { type: blob.type || "image/jpeg" }));
            })
            .catch((err) => {
                console.error("[AffidavitGeneration] failed to restore the affidavit scan file:", err);
                // Non-fatal: Submit just stays disabled, same as if nothing had been
                // uploaded yet — the lawyer can still re-pick the file manually.
            });

        return () => {
            cancelled = true;
        };
    }, [phase, uploadFile, formData.uploadedAffidavit]);

    // Liveness photo captured — compress, keep it in client state for the Step 4
    // face-match, persist it server-side (npub is already known by this point from
    // account creation). Only once the liveness challenge has actually succeeded
    // do we upload the affidavit scan and ID card to GCS (below) — uploading
    // earlier (as this used to, back in handleSubmit) meant a lawyer who never
    // completed or failed the liveness challenge still had their documents land
    // in storage with nothing ever attached to them.
    useEffect(() => {
        if (!liveness.image || phase !== "liveness") return;

        const saveLiveCheck = async () => {
            try {
                const compressed = await compressImage(liveness.image, IMAGE_LIMITS.selfie.maxWidthPx, IMAGE_LIMITS.selfie.quality);
                setIdFormData("liveCheckPhoto", compressed);

                const npub = formData.npub || searchParams.get("npub") || "";
                if (npub) {
                    await axios.post(`${API_URL}/api/signup`, {
                        npub,
                        is_lawyer: true,
                        live_check_photo: compressed,
                    });
                }
            } catch (err) {
                console.error("[AffidavitGeneration] failed to save live-check photo:", err);
                // Non-blocking for the server-side copy — the compressed photo is
                // already in client state, which is all Step 4 actually needs this
                // session. Flag it so the lawyer knows the durable copy may be missing.
                setLiveCheckSaveError(true);
            }

            // Liveness just succeeded — upload the affidavit scan and ID card now.
            // Both are hard requirements: a failure here keeps the lawyer on this
            // step (with the liveness capture already done, so retrying doesn't
            // mean redoing the color-flash challenge) instead of silently
            // continuing without a submission.
            setPhase("submitting");
            try {
                if (!uploadFile) throw new Error("Missing affidavit scan file.");
                let affidavitKey: string;
                try {
                    affidavitKey = await uploadAffidavitFile(uploadFile);
                } catch (err) {
                    throw new Error(`Affidavit scan upload failed: ${extractApiError(err)}`);
                }

                let idCardKey: string;
                try {
                    const idImage = useIdState.getState().formData.id;
                    const idBlob = await fetch(idImage).then(r => r.blob());
                    const idFile = new File([idBlob], "id_card.jpg", { type: "image/jpeg" });
                    idCardKey = await uploadAffidavitFile(idFile, "idCard");
                } catch (err) {
                    throw new Error(`ID card upload failed: ${extractApiError(err)}`);
                }

                // Deliberately does NOT create the submission yet — only stashes the
                // uploaded keys for faceVerification.tsx to submit once the face match
                // passes. Creating it here would mean failing that comparison leaves
                // behind a real row that started AI screening, showed "being reviewed"
                // on the Verification tab, and burned one of the three allowed attempts.
                setFormData("affidavitKey", affidavitKey);
                setFormData("idCardKey", idCardKey);
                onNext();
            } catch (err: unknown) {
                console.error("[AffidavitGeneration] document upload failed after liveness:", err);
                const msg = err instanceof Error ? err.message : extractApiError(err);
                setError(msg);
                setPhase("upload");
            }
        };

        saveLiveCheck();
    }, [liveness.image, phase]);

    useEffect(() => {
        if (phase !== "generating") return;
        setGenStageIdx(0);
        setGenProgress(genStages[0].progress);
        setGenDone(false);

        const timings = [0, 580, 1220, 1860];
        const timers = timings.map((t, i) =>
            setTimeout(() => {
                setGenStageIdx(i);
                setGenProgress(genStages[i].progress);
            }, t)
        );
        const doneTimer = setTimeout(() => {
            setGenProgress(100);
            setGenDone(true);
            setTimeout(() => setPhase("preview"), 420);
        }, 2400);

        return () => {
            timers.forEach(clearTimeout);
            clearTimeout(doneTimer);
        };
    }, [phase]);

    const handleInput = (key: string, e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData(key, e.target.value);
    };

    const handleIdCardUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = reader.result as string;
                setFormData("idCardImage", base64);
                // Don't clobber a reference photo already set by the preceding IBP
                // verification step (idVerification.tsx) — this upload is only for
                // the ID image embedded in the PDF. Only fall back to it as the
                // face-match reference photo if IBP didn't already supply one.
                if (!useIdState.getState().formData.id) {
                    setIdFormData("id", base64);
                }
            };
            reader.readAsDataURL(file);
        }
    };

    // ── Generate PDF ──────────────────────────────────────────────────────

    const generatePdf = () => {
        if (!formData.fullName.trim() || !formData.country.trim() || !formData.address.trim()
            || !formData.idCardImage) {
            setError("Please fill in all fields and upload your Lawyer ID card.");
            return;
        }
        setError("");

        const isPH = formData.country === "Philippines";
        const doc = new jsPDF({ unit: "mm", format: "a4" });
        const pageW = 210;
        const margin = 15;
        const contentW = 180;
        const numX = margin + 5;
        const clauseX = margin + 18;
        const clauseW = contentW - 18;
        const lineH = 5.5;
        let y = margin + 4;

        doc.setFontSize(13);
        doc.setFont("helvetica", "bold");
        doc.text("AFFIDAVIT OF LAWYER", pageW / 2, y, { align: "center" });
        y += 9;

        doc.setFontSize(10);
        const prefix = "I, ";
        const nameStr = `ATTY. ${formData.fullName.toUpperCase()},`;
        const suffixRaw = `of legal age, a citizen of ${formData.country}, with address at ${formData.address}, after having been duly sworn in accordance with law, hereby depose and state:`;

        doc.setFont("helvetica", "normal");
        const prefixW = doc.getTextWidth(prefix);
        doc.setFont("helvetica", "bold");
        const nameW = doc.getTextWidth(nameStr);
        doc.setFont("helvetica", "normal");

        doc.text(prefix, clauseX, y);
        doc.setFont("helvetica", "bold");
        doc.text(nameStr, clauseX + prefixW, y);
        doc.setFont("helvetica", "normal");

        const line1AvailW = clauseW - prefixW - nameW;
        const suffixWords = suffixRaw.split(" ");
        let line1Text = "";
        let splitAt = 0;
        for (let i = 0; i < suffixWords.length; i++) {
            const candidate = line1Text ? line1Text + " " + suffixWords[i] : suffixWords[i];
            if (doc.getTextWidth(" " + candidate) <= line1AvailW) {
                line1Text = candidate;
                splitAt = i + 1;
            } else break;
        }
        if (line1Text) doc.text(" " + line1Text, clauseX + prefixW + nameW, y);
        y += lineH;
        if (splitAt < suffixWords.length) {
            const rest = suffixWords.slice(splitAt).join(" ");
            const restLines = doc.splitTextToSize(rest, clauseW);
            doc.text(restLines, clauseX, y, { align: "justify", maxWidth: clauseW });
            y += restLines.length * lineH;
        }
        y += 4;

        doc.text("1.", numX, y);
        const c1Lines = doc.splitTextToSize(
            isPH
                ? "I am the person identified above as evidenced by my Integrated Bar of the Philippines ID:"
                : "I am the person identified above as evidenced by my lawyer/bar identification card:",
            clauseW
        );
        doc.text(c1Lines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += c1Lines.length * lineH + 4;

        const imgW = 130;
        const imgH = Math.round(imgW * 0.63);
        const imgX = (pageW - imgW) / 2;
        const imgFormat = formData.idCardImage.startsWith("data:image/png") ? "PNG" : "JPEG";
        try {
            doc.addImage(formData.idCardImage, imgFormat, imgX, y, imgW, imgH);
        } catch {
            doc.text("[ID card image]", pageW / 2, y + imgH / 2, { align: "center" });
        }
        y += imgH + 5;

        const clauseBodies = [
            isPH
                ? "I am a duly and currently admitted, active, in-good-standing, and licensed lawyer/attorney-at-law, authorized to practice law in my country. This can be publicly verified through the registry in IBP."
                : "I am a duly and currently admitted, active, in-good-standing, and licensed lawyer/attorney-at-law, authorized to practice law in my country. This can be publicly verified through my country's applicable bar or law society registry.",
            "I execute this Affidavit for the sole purpose that any concerned person or entity may verify my status as a licensed lawyer, and specifically for purposes of representation in relation to the matter described below, including for cross-border or international use.",
            "I declare under oath (or affirmation) that the statements/attachments in this Affidavit are true and correct/genuine to the best of my knowledge and belief.",
        ];
        clauseBodies.forEach((body, i) => {
            doc.text(`${i + 2}.`, numX, y);
            const lines = doc.splitTextToSize(body, clauseW);
            doc.text(lines, clauseX, y, { align: "justify", maxWidth: clauseW });
            y += lines.length * lineH + 3;
        });

        const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
        const closingLines = doc.splitTextToSize(
            `IN WITNESS WHEREOF, I signed this Affidavit on ${today} at ${formData.address}, ${formData.country}.`,
            clauseW
        );
        doc.text(closingLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += closingLines.length * lineH + 10;

        doc.setFont("helvetica", "bold");
        doc.text(`ATTY. ${formData.fullName.toUpperCase()}`, pageW / 2, y, { align: "center" });
        y += lineH;
        doc.setFont("helvetica", "normal");
        doc.text("Affiant", pageW / 2, y, { align: "center" });
        y += 10;

        const swornLines = doc.splitTextToSize(
            `SUBSCRIBED AND SWORN to before me on ${today} at ${formData.address}, ${formData.country}, who is personally known to me or who has the above identification.`,
            clauseW
        );
        doc.text(swornLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += swornLines.length * lineH + 5;

        const bottomY = y;
        const currentYear = new Date().getFullYear();
        ["Doc. No. _____.", "Page No. _____.", "Book No. _____.", `Series of ${currentYear}.`].forEach((line, i) => {
            doc.text(line, margin, bottomY + i * lineH);
        });
        doc.setFont("helvetica", "bold");
        doc.text("NOTARY PUBLIC", margin + contentW, bottomY, { align: "right" });
        doc.setFont("helvetica", "normal");

        const blob = doc.output("blob");
        setFormData("generatedPdfBlob", blob);
        const url = URL.createObjectURL(blob);
        setPdfBlobUrl(url);
        setPhase("generating");
    };

    const downloadPdf = () => {
        if (pdfBlobUrl) {
            const a = document.createElement("a");
            a.href = pdfBlobUrl;
            a.download = `Affidavit_of_Lawyer_${formData.fullName.replace(/\s+/g, "_")}.pdf`;
            a.click();
        }
    };

    const printPdf = () => {
        if (pdfBlobUrl) {
            const win = window.open(pdfBlobUrl);
            win?.print();
        }
    };

    const handleAffidavitUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            setUploadFile(file);
            const reader = new FileReader();
            reader.onload = () => {
                setFormData("uploadedAffidavit", reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!uploadFile) {
            setError("Please upload your signed, notarized, and apostilled affidavit scan.");
            return;
        }

        // The submission is created later, in faceVerification — make sure the store
        // carries the npub by then, falling back to the URL param. Without it that
        // submission would be created unlinked (no lawyer_id), which skips both the
        // ownership check and the three-attempt cap.
        const npub = formData.npub || searchParams.get("npub") || "";
        if (npub && npub !== formData.npub) setFormData("npub", npub);

        setError("");

        // The scan and ID card are NOT uploaded yet — that only happens once the
        // liveness challenge below actually succeeds (see the liveness effect),
        // so a lawyer who never completes it never has documents land in GCS.
        setPhase("liveness");
    };

    // ── Shared upload zone ────────────────────────────────────────────────

    const UploadZone = ({
        id, hasFile, preview, onUpload, accept,
    }: {
        id: string;
        hasFile: boolean;
        preview: string;
        onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
        accept: string;
    }) => (
        <Box
            component="label"
            htmlFor={id}
            sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 1,
                border: "2px dashed",
                borderColor: hasFile ? "success.main" : "divider",
                borderRadius: 2,
                p: hasFile ? 1.5 : 3,
                cursor: "pointer",
                transition: "border-color 0.2s",
                "&:hover": { borderColor: "primary.main" },
            }}
        >
            {preview ? (
                <>
                    <img src={preview} alt="preview" style={{ maxHeight: 180, borderRadius: 8, display: "block" }} />
                    <Typography variant="caption" color="text.secondary">Click to replace</Typography>
                </>
            ) : (
                <>
                    <UploadFileIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                    <Typography variant="body2" color="text.secondary">Click to upload</Typography>
                    <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
                </>
            )}
            <input id={id} type="file" accept={accept} hidden onChange={onUpload} />
        </Box>
    );

    // ── Render ────────────────────────────────────────────────────────────

    const phaseSubtitle: Record<Phase, string> = {
        form:       "Enter your legal details. These will be embedded in your affidavit document.",
        generating: "Please wait while your affidavit is being prepared.",
        preview:    "Your affidavit is generated. Print, sign, notarize, and apostille it — then upload the scan.",
        liveness:   "A quick liveness check — this confirms you're the one who submitted the scan.",
        upload:     "Upload a clear scan of your signed, notarized, and apostilled affidavit.",
        submitting: "Uploading and submitting your affidavit for AI screening...",
    };

    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
            {/* Full-viewport flash for the liveness color-reflectance check — must
                cover the real screen (not just the camera preview) since the point
                is to physically illuminate the user's face, not tint the video. */}
            <LivenessFlashOverlay flashColor={liveness.flashColor} />
            <Box sx={{
                width: "100%",
                maxWidth: 560,
                bgcolor: "white",
                borderRadius: 3,
                border: "1px solid",
                borderColor: "divider",
                p: { xs: 3, sm: 4 },
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}>
                <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
                    Affidavit of Lawyer
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    {phaseSubtitle[phase]}
                </Typography>

                {error && <Alert severity="error" sx={{ mb: 2.5 }}>{error}</Alert>}

                {/* ── Phase: Form ── */}
                {phase === "form" && (
                    <Stack spacing={2.5}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: 1.5, bgcolor: "grey.50", borderRadius: 2 }}>
                            <Typography variant="body2">
                                {formData.fullName || "—"}
                            </Typography>
                        </Box>

                        <Autocomplete<CountryOption>
                            options={COUNTRIES}
                            value={COUNTRIES.find(c => c.label === formData.country) ?? null}
                            onChange={(_, val) => setFormData("country", val?.label ?? "")}
                            getOptionLabel={(opt) => opt.label}
                            isOptionEqualToValue={(opt, val) => opt.label === val.label}
                            renderOption={(props, opt) => (
                                <li {...props} key={opt.label}>
                                    <span style={{ marginRight: 8, fontSize: "1.2em" }}>{opt.flag}</span>
                                    {opt.label}
                                </li>
                            )}
                            renderInput={(params) => <TextField {...params} label="Country" size="small" fullWidth />}
                        />

                        <TextField
                            label="Address"
                            value={formData.address}
                            onChange={(e) => handleInput("address", e)}
                            placeholder="Full address"
                            multiline
                            rows={2}
                            size="small"
                            fullWidth
                        />

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Lawyer ID Card Photo
                            </Typography>
                            <UploadZone
                                id="id-card-upload"
                                hasFile={!!formData.idCardImage}
                                preview={formData.idCardImage}
                                onUpload={handleIdCardUpload}
                                accept="image/*"
                            />
                        </Box>

                        <Box sx={{ display: "flex", justifyContent: "space-between", pt: 0.5 }}>
                            <Button variant="outlined" onClick={onPrev} sx={{ textTransform: "none" }}>
                                Previous
                            </Button>
                            <Button variant="contained" onClick={generatePdf} sx={{ textTransform: "none", fontWeight: 600 }}>
                                Generate Affidavit PDF
                            </Button>
                        </Box>
                    </Stack>
                )}

                {/* ── Phase: Generating ── */}
                {phase === "generating" && (
                    <Box sx={{ py: 5, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                        <Fade in={!genDone} timeout={300}>
                            <Box sx={{ display: genDone ? "none" : "flex", justifyContent: "center" }}>
                                <DescriptionIcon sx={{
                                    fontSize: 72,
                                    color: "primary.main",
                                    animation: `${float} 1.8s ease-in-out infinite`,
                                }} />
                            </Box>
                        </Fade>
                        <Fade in={genDone} timeout={300}>
                            <Box sx={{ display: genDone ? "flex" : "none", justifyContent: "center" }}>
                                <CheckCircleIcon sx={{ fontSize: 72, color: "success.main" }} />
                            </Box>
                        </Fade>

                        <Box sx={{ width: "100%" }}>
                            <Box sx={{ display: "flex", justifyContent: "space-between", mb: 1 }}>
                                <Typography variant="body2" color="text.secondary">
                                    {genDone ? "Document ready" : genStages[genStageIdx].label}
                                </Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                                    {Math.round(genProgress)}%
                                </Typography>
                            </Box>
                            <LinearProgress
                                variant="determinate"
                                value={genProgress}
                                color={genDone ? "success" : "primary"}
                                sx={{
                                    height: 7,
                                    borderRadius: 4,
                                    "& .MuiLinearProgress-bar": { transition: "transform 0.55s ease" },
                                }}
                            />
                        </Box>
                    </Box>
                )}

                {/* ── Phase: Preview ── */}
                {phase === "preview" && (
                    <Stack spacing={2.5}>
                        <Alert severity="success" icon={<DescriptionIcon />}>
                            <AlertTitle>Affidavit Generated</AlertTitle>
                            Download or print it, complete the steps below, then return to upload your scan.
                        </Alert>

                        <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2.5 }}>
                            <Typography variant="subtitle2" sx={{ mb: 2 }}>Complete these steps:</Typography>
                            <Stack spacing={1.5}>
                                {[
                                    "Print and sign the document",
                                    "Have it notarized",
                                    "Have it apostilled",
                                    "Scan and upload the completed document",
                                ].map((step, i) => (
                                    <Box key={step} sx={{ display: "flex", gap: 1.5, alignItems: "center" }}>
                                        <Box sx={{
                                            width: 26, height: 26, borderRadius: "50%",
                                            bgcolor: "primary.main", color: "white",
                                            display: "flex", alignItems: "center", justifyContent: "center",
                                            flexShrink: 0, fontSize: "0.75rem", fontWeight: 700,
                                        }}>
                                            {i + 1}
                                        </Box>
                                        <Typography variant="body2">{step}</Typography>
                                    </Box>
                                ))}
                            </Stack>
                        </Box>

                        <Stack direction="row" spacing={1.5}>
                            <Button fullWidth variant="outlined" startIcon={<DownloadIcon />} onClick={downloadPdf} sx={{ textTransform: "none" }}>
                                Download PDF
                            </Button>
                            <Button fullWidth variant="outlined" startIcon={<PrintIcon />} onClick={printPdf} sx={{ textTransform: "none" }}>
                                Print
                            </Button>
                        </Stack>

                        <Divider />

                        {mode === "generate-only" ? (
                            <Button fullWidth variant="contained" size="large" onClick={onFinish} sx={{ textTransform: "none", fontWeight: 600 }}>
                                Finished
                            </Button>
                        ) : (
                            <Button fullWidth variant="contained" size="large" onClick={() => setPhase("liveness")} sx={{ textTransform: "none", fontWeight: 600 }}>
                                I have my signed, notarized document
                            </Button>
                        )}

                        <Button fullWidth variant="text" onClick={() => setPhase("form")} sx={{ textTransform: "none", color: "text.secondary" }}>
                            Go back and edit
                        </Button>
                    </Stack>
                )}

                {/* ── Phase: Liveness (right after uploading the scan — see the
                    file header for why this doesn't happen back at account creation) ── */}
                {phase === "liveness" && liveness.phase === "ready" && (
                    <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", py: 2 }}>
                        {liveCheckSaveError && (
                            <Alert severity="warning" sx={{ mb: 2, width: "100%" }}>
                                Your last live-check photo couldn't be saved to your account, but you can still continue.
                            </Alert>
                        )}
                        <Box sx={{ display: "flex", justifyContent: "center", mb: 4 }}>
                            <Box sx={{ width: 220, height: 220, borderRadius: "50%", border: "4px solid", borderColor: "primary.main", display: "flex", alignItems: "center", justifyContent: "center", animation: `${pulse} 2s infinite` }}>
                                <PersonIcon sx={{ fontSize: 100, color: "primary.light" }} />
                            </Box>
                        </Box>
                        <Box
                            sx={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 1.75,
                                width: "100%",
                                p: 2,
                                mb: 2,
                                borderRadius: 2,
                                bgcolor: "#fff3e0",
                            }}
                        >
                            <Box
                                sx={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: "50%",
                                    bgcolor: "white",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    flexShrink: 0,
                                }}
                            >
                                <FlashOnIcon sx={{ fontSize: 22, color: "#e65100" }} />
                            </Box>
                            <Box sx={{ textAlign: "left" }}>
                                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.25 }}>
                                    Before you begin
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5, display: "block" }}>
                                    This step briefly flashes colors on your screen to confirm you're
                                    physically present. If you're sensitive to flashing lights, use
                                    "Report an Issue" to request an alternative verification method.
                                </Typography>
                            </Box>
                        </Box>
                        <Box
                            sx={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 1.75,
                                width: "100%",
                                p: 2,
                                mb: 3,
                                borderRadius: 2,
                                bgcolor: "#e3f2fd",
                            }}
                        >
                            <Box
                                sx={{
                                    width: 40,
                                    height: 40,
                                    borderRadius: "50%",
                                    bgcolor: "white",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    flexShrink: 0,
                                }}
                            >
                                <Brightness7Icon sx={{ fontSize: 22, color: "#1565c0" }} />
                            </Box>
                            <Box sx={{ textAlign: "left" }}>
                                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.25 }}>
                                    Turn up your screen brightness
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5, display: "block" }}>
                                    This check relies on your screen's light reflecting off your face —
                                    80–100% brightness gives the most reliable result.
                                </Typography>
                            </Box>
                        </Box>
                        <Button fullWidth variant="contained" size="large" onClick={liveness.start} sx={{ py: 1.5 }}>
                            I'm Ready — Start Verification
                        </Button>
                    </Box>
                )}

                {phase === "liveness" && liveness.phase === "retry" && (
                    <Card sx={{ textAlign: "center" }}>
                        <CardContent sx={{ p: 4 }}>
                            <VideocamIcon sx={{ fontSize: 72, color: "success.main", mb: 2 }} />
                            <Typography variant="h6" sx={{ fontWeight: "bold", mb: 1 }}>Let's try another take</Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>We could not capture clearly. Please retry.</Typography>
                            <Box
                                sx={{
                                    display: "flex",
                                    alignItems: "flex-start",
                                    gap: 1.75,
                                    width: "100%",
                                    p: 2,
                                    mb: 3,
                                    borderRadius: 2,
                                    bgcolor: "#e3f2fd",
                                    textAlign: "left",
                                }}
                            >
                                <Box
                                    sx={{
                                        width: 40,
                                        height: 40,
                                        borderRadius: "50%",
                                        bgcolor: "white",
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        flexShrink: 0,
                                    }}
                                >
                                    <Brightness7Icon sx={{ fontSize: 22, color: "#1565c0" }} />
                                </Box>
                                <Box>
                                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.25 }}>
                                        Turn up your screen brightness
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5, display: "block" }}>
                                        This check relies on your screen's light reflecting off your face —
                                        80–100% brightness is the most common fix when this doesn't clear.
                                    </Typography>
                                </Box>
                            </Box>
                            <Button fullWidth variant="contained" onClick={liveness.reset}>Retry Capture</Button>
                        </CardContent>
                    </Card>
                )}

                {phase === "liveness" && (liveness.phase === "active" || liveness.phase === "loading") && (
                    <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", py: 2 }}>
                        {liveness.phase === "loading" ? (
                            <LinearProgress sx={{ width: 200, my: 4 }} />
                        ) : (
                            <>
                                <Stepper activeStep={liveness.passedChallenges.length} sx={{ mb: 3, width: "100%" }}>
                                    {[0, 1, 2].map((i) => <Step key={i}><StepLabel /></Step>)}
                                </Stepper>

                                {/* The flash overlay deliberately covers this preview, so the colour
                                    washes over the lawyer's own face on screen — see
                                    LivenessFlashOverlay for why that costs nothing physically. */}
                                <Box sx={{ width: 220, height: 220, borderRadius: "50%", overflow: "hidden", border: "4px solid", borderColor: liveness.challengeFeedback === "pass" ? "success.main" : "primary.main", transition: "border-color 0.2s", mb: 2 }}>
                                    <Camera ref={liveness.videoRef} facingMode="user" aspectRatio={1} errorMessages={cameraErrorMessages} />
                                </Box>

                                <Typography variant="h6" sx={{ textAlign: "center", fontWeight: "bold", mb: 0.5 }}>
                                    {liveness.isVerified
                                        ? liveness.getReadyPhase
                                            ? "Get ready!"
                                            : liveness.retrying
                                            ? "One more check — hold still…"
                                            : liveness.flashColor
                                            ? "Verifying…"
                                            : liveness.countdown !== null
                                            ? `Taking photo in ${liveness.countdown}…`
                                            : "Processing photo…"
                                        : liveness.currentChallenge
                                        ? `Challenge ${liveness.passedChallenges.length + 1} of 3 — ${liveness.friendlyChallengeText(liveness.currentChallenge)}`
                                        : "Loading…"}
                                </Typography>
                            </>
                        )}
                    </Box>
                )}

                {/* ── Phase: Upload ── */}
                {phase === "upload" && (
                    <Stack spacing={2.5} component="form" onSubmit={handleSubmit}>
                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Affidavit Scan
                            </Typography>
                            <UploadZone
                                id="affidavit-upload"
                                hasFile={!!uploadFile}
                                preview={formData.uploadedAffidavit}
                                onUpload={handleAffidavitUpload}
                                accept="image/jpeg,image/png"
                            />
                        </Box>

                        <Box sx={{ display: "flex", justifyContent: "space-between", pt: 0.5 }}>
                            {/* This is the first phase reached in submit mode (generate-only
                                mode never visits it at all) — going back means leaving this
                                flow step entirely, same as any other first-phase "Back". */}
                            <Button variant="outlined" onClick={onPrev} sx={{ textTransform: "none" }}>
                                Back
                            </Button>
                            <Button type="submit" variant="contained" disabled={!uploadFile} sx={{ textTransform: "none", fontWeight: 600 }}>
                                Submit for Screening
                            </Button>
                        </Box>
                    </Stack>
                )}

                {/* ── Phase: Submitting ── */}
                {phase === "submitting" && (
                    <Box sx={{ py: 6, display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                        <CircularProgress size={48} />
                        <Typography variant="body1">Uploading your affidavit...</Typography>
                        <Typography variant="body2" color="text.secondary">This may take a moment.</Typography>
                    </Box>
                )}
            </Box>
        </Box>
    );
};

export default AffidavitGeneration;
