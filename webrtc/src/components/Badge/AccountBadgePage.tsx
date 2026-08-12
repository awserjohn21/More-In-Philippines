import { useEffect, useState } from "react";
import axios from "axios";
import {
    Box,
    Button,
    Card,
    CardContent,
    CircularProgress,
    Container,
    Typography,
} from "@mui/material";
import api from "../Utils/apiClient";
import { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { BADGE_LABELS, pendingBadgeMessage } from "./badgeCopy";

/** Shape returned by GET /api/account/badge. */
interface AccountBadge {
    badge_image: string; // data:image/jpeg;base64,...
    badge_type: string;
    issued_at: string;
    badge_version: number;
}

type LoadState =
    | { status: "loading" }
    | { status: "ready"; badge: AccountBadge }
    | { status: "pending" } // 404 — no badge issued yet (expected, not an error)
    | { status: "error"; message: string };

/**
 * Role-aware account badge screen. Fetches the authenticated caller's OWN badge
 * (scoped server-side to their npub) and renders it. A 404 is the expected
 * "badge pending" state — for a lawyer, it means their application is still
 * awaiting Super Admin / Paralegal approval — and is shown as an informational
 * panel rather than surfaced as an error.
 */
export default function AccountBadgePage() {
    const [state, setState] = useState<LoadState>({ status: "loading" });

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const resp = await api.get<AccountBadge>("/api/account/badge");
                if (!cancelled) setState({ status: "ready", badge: resp.data });
            } catch (err) {
                if (cancelled) return;
                // 404 is the expected "not issued yet" state — never alert on it.
                if (axios.isAxiosError(err) && err.response?.status === 404) {
                    setState({ status: "pending" });
                    return;
                }
                const message = extractApiError(err);
                console.error("[AccountBadge] failed to load badge:", err);
                showAlert(message, "danger");
                setState({ status: "error", message });
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, []);

    const handleSave = (badge: AccountBadge) => {
        // The badge is a base64 data URL — trigger a download to the device.
        const link = document.createElement("a");
        link.href = badge.badge_image;
        link.download = `autodrafter-${badge.badge_type}-badge.jpg`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <Container sx={{ py: 5, maxWidth: 720 }}>
            <Typography variant="h5" sx={{ mb: 0.5 }}>My Badge</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 4 }}>
                Your MIL - Online credential — an attestation of your role and standing on this Host.
            </Typography>

            {state.status === "loading" && (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "text.secondary" }}>
                    <CircularProgress size={16} />
                    <Typography variant="body2">Loading your badge…</Typography>
                </Box>
            )}

            {state.status === "pending" && (
                <Card variant="outlined" sx={{ borderColor: "warning.main" }}>
                    <CardContent>
                        <Typography variant="subtitle1" sx={{ mb: 1 }}>Badge pending</Typography>
                        <Typography variant="body2">{pendingBadgeMessage()}</Typography>
                    </CardContent>
                </Card>
            )}

            {state.status === "error" && (
                <Card variant="outlined" sx={{ borderColor: "error.main" }}>
                    <CardContent>
                        <Typography variant="subtitle1" sx={{ mb: 1 }}>Couldn&apos;t load your badge</Typography>
                        <Typography variant="body2">{state.message}</Typography>
                    </CardContent>
                </Card>
            )}

            {state.status === "ready" && (
                <Card elevation={2}>
                    <CardContent sx={{ textAlign: "center" }}>
                        <Box
                            component="img"
                            src={state.badge.badge_image}
                            alt={`${BADGE_LABELS[state.badge.badge_type] ?? state.badge.badge_type} badge`}
                            sx={{ maxWidth: "100%", height: "auto", borderRadius: 1, mb: 3 }}
                        />
                        <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 3, mb: 3, color: "text.secondary" }}>
                            <Typography variant="body2">
                                <strong>Role:</strong>{" "}
                                {BADGE_LABELS[state.badge.badge_type] ?? state.badge.badge_type}
                            </Typography>
                            <Typography variant="body2">
                                <strong>Issued:</strong>{" "}
                                {new Date(state.badge.issued_at).toLocaleDateString()}
                            </Typography>
                            <Typography variant="body2">
                                <strong>Version:</strong> {state.badge.badge_version}
                            </Typography>
                        </Box>
                        <Button
                            variant="contained"
                            onClick={() => handleSave(state.badge)}
                            sx={{ textTransform: "none" }}
                        >
                            Save to device
                        </Button>
                    </CardContent>
                </Card>
            )}
        </Container>
    );
}
