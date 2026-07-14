import { useState } from "react";
import { Box, Typography, Button, Stack } from "@mui/material";
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import api, { extractApiError } from "../../../Utils/apiClient";
import { SignupProps } from "../../../Props/SignupProps";
import {useIdState} from "../../../States/AuthStates"
import { showAlert } from "../../../Utils/AlertContext";


/**
 * IBP QR-scan step for Philippine lawyers. On a successful IBP lookup, the IBP-sourced
 * photo (not the QR photo itself) is written into formData.id, replacing whatever the
 * self-upload step already set it to. On failure or skip, formData.id is left untouched —
 * the self-upload's value (if any) remains the face-match reference photo.
 *
 * Renders as embeddable content (no page-level wrapper) so it can be interposed inside
 * affidavitGeneration.tsx's card, or centered by a wrapper at the call site (see
 * verifcation.tsx) when used standalone.
 */
const IdVerification = ({onNext, onPrev}: SignupProps) => {
    const {formData, setFormData} = useIdState((state) => state)
    const [qrImage, setQrImage] = useState("");
    const [submitting, setSubmitting] = useState(false);

    /** Reads selected file as data URL and holds it locally (does not touch formData.id). */
    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                setQrImage(reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    /** Submits the QR photo to /api/idp_verify; on a valid match, uses the IBP photo as the reference photo. */
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!qrImage.trim()) {
            showAlert('Please select a close-up photo of the QR code first', 'warning')
            return;
        }

        setSubmitting(true);
        try {
            const response = await api.post(`/api/idp_verify`, {
                data: qrImage
            })
            if (response.data.valid) {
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

    return (
        <Box component="form" onSubmit={handleSubmit}>
            <Typography variant="h6" sx={{ fontWeight: 600, mb: 0.5 }}>
                Scan Your IBP QR Code
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                Take a close-up photo of just the QR code on your IBP ID — not the whole card.
                This lets us verify you against official IBP records.
            </Typography>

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
                    borderColor: qrImage ? "success.main" : "divider",
                    borderRadius: 2,
                    p: qrImage ? 1.5 : 3,
                    cursor: "pointer",
                    transition: "border-color 0.2s",
                    "&:hover": { borderColor: "primary.main" },
                }}
            >
                {qrImage ? (
                    <img src={qrImage} alt="QR code preview" style={{ maxHeight: 180, borderRadius: 8, display: "block" }} />
                ) : (
                    <>
                        <QrCodeScannerIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                        <Typography variant="body2" color="text.secondary">Click to upload</Typography>
                        <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
                    </>
                )}
                <input id="ibp_qr" type="file" accept="image/*" hidden onChange={handleImageUpload} />
            </Box>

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
            <Box sx={{ textAlign: "center", pt: 1 }}>
                <Button variant="text" onClick={onNext} disabled={submitting} sx={{ textTransform: "none" }}>
                    Skip — I'll upload my ID card instead
                </Button>
            </Box>
        </Box>
    )
}

export default IdVerification
