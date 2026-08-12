import { useState } from "react";
import { Box, Typography, Button, Stack, Divider } from "@mui/material";
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import api, { extractApiError } from "../../../Utils/apiClient";
import QrCameraCapture from "./QrCameraCapture";
import { SignupProps } from "../../../Props/SignupProps";
import {useIdState, useAffidavitState} from "../../../States/AuthStates"
import { showAlert } from "../../../Utils/AlertContext";
import { validateAndCompress } from "../../../Utils/imageUtils";


/**
 * ID verification step. Two ways to establish the face-match reference photo:
 * scan an IBP QR code (Philippine lawyers only — verified against official IBP
 * records, takes priority when successful, and only offered when the lawyer's
 * country is the Philippines since IBP has no equivalent elsewhere), or upload
 * a photo of the ID card directly (the only option for non-PH lawyers). On a
 * successful IBP lookup, the IBP-sourced photo (not the QR photo itself) is
 * written into formData.id, replacing whatever the self-upload already set it
 * to. On failure, formData.id is left untouched — the self-upload's value (if
 * any) remains the reference photo.
 *
 * Renders as embeddable content (no page-level wrapper) so it can be interposed
 * inside another card, or centered by a wrapper at the call site (see
 * verifcation.tsx) when used standalone.
 */
const IdVerification = ({onNext, onPrev}: SignupProps) => {
    const {formData, setFormData} = useIdState((state) => state)
    const { formData: affidavitFormData, setFormData: setAffidavitFormData } = useAffidavitState((state) => state);
    const isPH = affidavitFormData.country === "Philippines";
    const [qrImage, setQrImage] = useState("");
    const [submitting, setSubmitting] = useState(false);

    /** Validates + compresses the selected file and holds it locally (does not touch formData.id). */
    const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            const dataUrl = await validateAndCompress(file, "idCard");
            setQrImage(dataUrl);
        } catch (err) {
            showAlert(err instanceof Error ? err.message : "Failed to process image", "danger");
        } finally {
            event.target.value = "";
        }
    };

    /** Submits the QR photo to /api/idp_verify; on a valid match, uses the IBP photo as the reference photo. */
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!qrImage.trim()) {
            showAlert('Please take or upload a close-up photo of the QR code first', 'warning')
            return;
        }

        setSubmitting(true);
        try {
            const response = await api.post(`/api/idp_verify`, {
                data: qrImage
            })
            if (response.data.valid) {
                if (response.data.registry_url) {
                    setAffidavitFormData('verifiedRegistryUrl', response.data.registry_url);
                }
                if (response.data.photo_base64) {
                    setFormData('id', response.data.photo_base64);
                    showAlert('IBP ID verified', 'success')
                } else {
                    // Name/roll number matched, but the photo itself couldn't be fetched
                    // (transient IBP issue) — say so explicitly rather than silently
                    // falling back to the self-uploaded ID card with no explanation.
                    showAlert(
                        'IBP record matched, but the reference photo could not be retrieved. Continuing with your uploaded ID card as the reference photo instead.',
                        'warning'
                    )
                }
                onNext();
            } else {
                showAlert('No matching IBP record found. You can continue and upload your ID card instead.', 'warning');
            }
        } catch (err) {
            console.error("[IdVerification] IBP verification request failed:", err);
            showAlert(
                `${extractApiError(err)} You can continue and upload your ID card instead.`,
                'danger'
            )
        } finally {
            setSubmitting(false);
        }
    }

    /** Uploads the ID card photo directly as the face-match reference photo — for
     * lawyers without an IBP QR code to scan (non-PH lawyers, or IBP unavailable). */
    const handleSelfUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            const dataUrl = await validateAndCompress(file, "idCard");
            setFormData('id', dataUrl);
            onNext();
        } catch (err) {
            showAlert(err instanceof Error ? err.message : "Failed to process image", "danger");
        } finally {
            event.target.value = "";
        }
    };

    /** Upload fallback for the QR photo — used when QrCameraCapture can't open a camera.
     * `capture="environment"` makes mobile browsers that lack getUserMedia (or block it
     * on this origin) still open the camera app rather than the photo library. */
    const qrUploadFallback = (
        <Box
            component="label"
            htmlFor="ibp_qr"
            sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 1,
                border: "2px dashed",
                borderColor: "divider",
                borderRadius: 2,
                p: 3,
                cursor: "pointer",
                transition: "border-color 0.2s",
                "&:hover": { borderColor: "primary.main" },
            }}
        >
            <QrCodeScannerIcon sx={{ fontSize: 36, color: "text.disabled" }} />
            <Typography variant="body2" color="text.secondary">Click to upload</Typography>
            <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
            <input id="ibp_qr" type="file" accept="image/*" capture="environment" hidden onChange={handleImageUpload} />
        </Box>
    );

    return (
        <Box>
            {isPH && (
                <Box component="form" onSubmit={handleSubmit}>
                    <Typography variant="h6" sx={{ fontWeight: 600, mb: 0.5 }}>
                        Scan Your IBP QR Code
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                        Hold your camera close to just the QR code on your IBP ID — not the whole card.
                        This lets us verify you against official IBP records.
                    </Typography>

                    {qrImage ? (
                        <Box
                            sx={{
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: 1,
                                border: "2px dashed",
                                borderColor: "success.main",
                                borderRadius: 2,
                                p: 1.5,
                            }}
                        >
                            <img src={qrImage} alt="QR code preview" style={{ maxHeight: 180, borderRadius: 8, display: "block" }} />
<<<<<<< HEAD
                        ) : (
                            <>
                                <QrCodeScannerIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                                <Typography variant="body2" color="text.secondary">Click to upload</Typography>
                                <Typography variant="caption" color="text.disabled">JPEG or PNG, max 10MB</Typography>
                            </>
                        )}
                        <input id="ibp_qr" type="file" accept="image/*" hidden onChange={handleImageUpload} />
                    </Box>
=======
                            <Button size="small" onClick={() => setQrImage("")} sx={{ textTransform: "none" }}>
                                Retake
                            </Button>
                        </Box>
                    ) : (
                        // Unmounted as soon as a shot is taken, which releases the camera
                        // immediately; "Retake" remounts it.
                        <QrCameraCapture onCapture={setQrImage} fallback={qrUploadFallback} />
                    )}
>>>>>>> origin/ann-dev

                    {formData.id && (
                        <Typography variant="body2" color="success.main" sx={{ mt: 1.5 }}>
                            ✓ Reference photo verified via IBP
                        </Typography>
                    )}

                    <Stack direction="row" sx={{ justifyContent: "space-between", pt: 2.5 }}>
                        <Button variant="outlined" onClick={onPrev} disabled={submitting} sx={{ textTransform: "none" }}>
                            Previous
                        </Button>
                        <Button type="submit" variant="contained" disabled={submitting} sx={{ textTransform: "none", fontWeight: 600 }}>
                            Verify
                        </Button>
                    </Stack>

                    <Divider sx={{ my: 2.5 }}>
                        <Typography variant="caption" color="text.secondary">or</Typography>
                    </Divider>
                </Box>
            )}

            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {isPH
                    ? "No IBP QR code handy? Upload a photo of your lawyer ID card directly."
                    : "Upload a photo of your lawyer ID card."}
            </Typography>
            <Box
                component="label"
                htmlFor="id-card-self-upload"
                sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 1,
                    border: "2px dashed",
                    borderColor: "divider",
                    borderRadius: 2,
                    p: 3,
                    cursor: "pointer",
                    transition: "border-color 0.2s",
                    "&:hover": { borderColor: "primary.main" },
                }}
            >
                <UploadFileIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                <Typography variant="body2" color="text.secondary">Click to upload your ID card</Typography>
                <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
                <input id="id-card-self-upload" type="file" accept="image/*" hidden onChange={handleSelfUpload} />
            </Box>

            {!isPH && (
                <Stack direction="row" sx={{ justifyContent: "flex-start", pt: 2.5 }}>
                    <Button variant="outlined" onClick={onPrev} sx={{ textTransform: "none" }}>
                        Previous
                    </Button>
                </Stack>
            )}
        </Box>
    )
}

export default IdVerification
