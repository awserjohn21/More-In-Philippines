import { useEffect, useRef, useState } from "react";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import PhotoCameraIcon from "@mui/icons-material/PhotoCamera";
import { showAlert } from "../../../Utils/AlertContext";

type Phase = "starting" | "live" | "unavailable";

interface QrCameraCaptureProps {
    /** Receives the captured frame as a `data:image/jpeg;base64,...` URL. */
    onCapture: (dataUrl: string) => void;
    /** Rendered in place of the live view when no camera can be opened. */
    fallback: React.ReactNode;
}

/**
 * Live rear-camera capture for the IBP QR photo, with graceful degradation to the
 * caller-supplied file-upload `fallback`.
 *
 * Why a hand-rolled stream instead of the `react-camera-pro` <Camera> used by the
 * liveness flow: the fallback decision needs a programmatic success/failure signal,
 * and <Camera> only renders its error text internally (no error callback). Probing
 * with a throwaway getUserMedia before mounting <Camera> isn't viable either —
 * Chrome holds an exclusive device lock for ~200ms after track.stop() and rejects
 * the second acquisition with AbortError/NotReadableError (see the same caveat in
 * DeviceSettingsDialog). One stream, one error path.
 *
 * The frame is drawn at the video's native resolution rather than its on-screen
 * size, so downscaling the preview doesn't cost the QR code the detail the backend
 * decoder needs.
 */
const QrCameraCapture = ({ onCapture, fallback }: QrCameraCaptureProps) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const [phase, setPhase] = useState<Phase>("starting");
    const [unavailableReason, setUnavailableReason] = useState("");

    useEffect(() => {
        // Absent on insecure origins (plain-http LAN testing) and older browsers —
        // not an error, just a device that goes straight to the upload fallback.
        if (!navigator.mediaDevices?.getUserMedia) {
            setUnavailableReason("Your browser can't open the camera on this page.");
            setPhase("unavailable");
            return;
        }

        // Guards against React Strict Mode's double-mount: if the effect is torn down
        // before getUserMedia resolves, the resolved stream is orphaned and would keep
        // the camera LED on, so stop it on arrival instead of storing it.
        let cancelled = false;

        navigator.mediaDevices
            .getUserMedia({
                audio: false,
                video: {
                    facingMode: { ideal: "environment" },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                },
            })
            .then((stream) => {
                if (cancelled) {
                    stream.getTracks().forEach((track) => track.stop());
                    return;
                }
                streamRef.current = stream;
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                    videoRef.current.play().catch((err) => {
                        console.warn("[QrCameraCapture] preview autoplay blocked:", err);
                    });
                }
                setPhase("live");
            })
            .catch((err: unknown) => {
                console.warn("[QrCameraCapture] getUserMedia failed:", err);
                if (cancelled) return;

                let reason = "The camera couldn't be opened.";
                if (err instanceof DOMException) {
                    if (err.name === "NotAllowedError") {
                        reason = "Camera access was blocked for this page.";
                        // Denial is the one case the lawyer can act on (re-grant in browser
                        // settings), so it gets a toast as well as the inline notice. A
                        // missing/unsupported camera is an expected device limitation, not a
                        // failure worth interrupting signup for — the inline notice covers it.
                        showAlert(
                            "Camera access was denied. Allow camera permission in your browser settings, or upload a photo of the QR code instead.",
                            "warning"
                        );
                    } else if (err.name === "NotFoundError" || err.name === "OverconstrainedError") {
                        reason = "No camera was found on this device.";
                    } else {
                        reason = `The camera couldn't be opened (${err.name}).`;
                    }
                }
                setUnavailableReason(reason);
                setPhase("unavailable");
            });

        return () => {
            cancelled = true;
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        };
    }, []);

    /** Grabs the current frame at native resolution and hands it to the caller. */
    const handleCapture = () => {
        const video = videoRef.current;
        if (!video || !video.videoWidth) {
            showAlert("The camera isn't ready yet — give it a moment and try again.", "warning");
            return;
        }

        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d");
        if (!context) {
            console.error("[QrCameraCapture] 2D canvas context unavailable");
            showAlert(
                "This browser couldn't process the photo. Please upload a photo of the QR code instead.",
                "danger"
            );
            setUnavailableReason("This browser couldn't process a captured photo.");
            setPhase("unavailable");
            return;
        }

        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        onCapture(canvas.toDataURL("image/jpeg", 0.92));
    };

    if (phase === "unavailable") {
        return (
            <Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    {unavailableReason} Upload a close-up photo of the QR code instead.
                </Typography>
                {fallback}
            </Box>
        );
    }

    return (
        <Box>
            <Box
                sx={{
                    position: "relative",
                    borderRadius: 2,
                    overflow: "hidden",
                    bgcolor: "common.black",
                    aspectRatio: "4 / 3",
                }}
            >
                <video
                    ref={videoRef}
                    muted
                    autoPlay
                    playsInline
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
                {phase === "starting" && (
                    <Box
                        sx={{
                            position: "absolute",
                            inset: 0,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 1.5,
                        }}
                    >
                        <CircularProgress size={28} sx={{ color: "common.white" }} />
                        <Typography variant="body2" sx={{ color: "common.white" }}>
                            Starting camera…
                        </Typography>
                    </Box>
                )}
            </Box>

            <Stack direction="row" sx={{ justifyContent: "center", pt: 1.5 }}>
                <Button
                    variant="contained"
                    startIcon={<PhotoCameraIcon />}
                    onClick={handleCapture}
                    disabled={phase !== "live"}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                >
                    Take Photo
                </Button>
            </Stack>
        </Box>
    );
};

export default QrCameraCapture;
