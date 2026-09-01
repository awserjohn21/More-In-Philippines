import { useEffect, useState } from "react";
import { Box, Typography, Button, Card, CircularProgress } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import axios from "axios";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useTokenState } from "../../States/AuthStates";
import { BADGE_LABELS, pendingBadgeMessage } from "../../Badge/badgeCopy";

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
    | { status: "pending" } // 404 — expected "not issued yet", not an error
    | { status: "error"; message: string };

/**
 * Badge panel for the Profile page. Fetches the authenticated caller's OWN badge
 * (server-scoped to their npub) and renders it with a save-to-device action. A
 * 404 is the expected "badge pending" state (e.g. a lawyer awaiting approval) and
 * is shown as an informational panel, never surfaced as an error alert.
 */
export default function ProfileBadge() {
    const [state, setState] = useState<LoadState>({ status: "loading" });
    const npub = useTokenState((s) => s.npub);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const resp = await api.get<AccountBadge>("/api/account/badge");
                if (!cancelled) setState({ status: "ready", badge: resp.data });
            } catch (err) {
                if (cancelled) return;
                if (axios.isAxiosError(err) && err.response?.status === 404) {
                    setState({ status: "pending" });
                    return;
                }
                const message = extractApiError(err);
                console.error("[ProfileBadge] failed to load badge:", err);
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
        const link = document.createElement("a");
        link.href = badge.badge_image;
        link.download = `autodrafter-${badge.badge_type}-badge.jpg`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    if (state.status === "loading") {
        return (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, color: "text.secondary" }}>
                <CircularProgress size={20} />
                <Typography variant="body2">Loading your badge…</Typography>
            </Box>
        );
    }

    if (state.status === "pending") {
        return (
            <Box>
                <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
                    Badge pending
                </Typography>
                <Typography variant="body2" color="text.secondary">
                    {pendingBadgeMessage()}
                </Typography>
            </Box>
        );
    }

    if (state.status === "error") {
        return (
            <Box>
                <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
                    Couldn&apos;t load your badge
                </Typography>
                <Typography variant="body2" color="text.secondary">
                    {state.message}
                </Typography>
            </Box>
        );
    }

    const { badge } = state;
    const label = BADGE_LABELS[badge.badge_type] ?? badge.badge_type;
    const meta: [string, string][] = [
        ["Issued", new Date(badge.issued_at).toLocaleDateString()],
        ["Version", String(badge.badge_version)],
        ["Role", label],
    ];

    return (
        <Box sx={{ maxWidth: 820 }}>
            <Card
                elevation={0}
                sx={{
                    p: { xs: 2, sm: 3 },
                    border: "1px solid",
                    borderColor: "divider",
                    borderRadius: 2,
                }}
            >
                {/* The image IS the badge: it is generated and signed server-side, so it is
                    shown rather than re-drawn in HTML, which could drift from what was
                    actually issued. Everything around it is chrome. */}
                <Box
                    component="img"
                    src={badge.badge_image}
                    alt={`${label} badge`}
                    sx={{ display: "block", width: "100%", height: "auto", borderRadius: 1.5 }}
                />

                <Box
                    sx={{
                        display: "flex", flexWrap: "wrap", gap: 4, mt: 2.5, pt: 2.5,
                        borderTop: "1px solid", borderColor: "divider",
                    }}
                >
                    {meta.map(([k, v]) => (
                        <Box key={k}>
                            <Typography
                                sx={{
                                    fontSize: "0.55rem", letterSpacing: "0.16em",
                                    textTransform: "uppercase", color: "text.secondary",
                                }}
                            >
                                {k}
                            </Typography>
                            <Typography sx={{ fontSize: "0.82rem", fontVariantNumeric: "tabular-nums" }}>
                                {v}
                            </Typography>
                        </Box>
                    ))}
                </Box>

                {npub && (
                    <Box sx={{ mt: 2.5 }}>
                        <Typography
                            sx={{
                                fontSize: "0.55rem", letterSpacing: "0.16em",
                                textTransform: "uppercase", color: "text.secondary",
                            }}
                        >
                            Public key
                        </Typography>
                        <Typography
                            sx={{
                                fontSize: "0.82rem", fontVariantNumeric: "tabular-nums",
                                wordBreak: "break-all",
                            }}
                        >
                            {npub}
                        </Typography>
                    </Box>
                )}
            </Card>

            <Box sx={{ display: "flex", gap: 1.25, mt: 2, flexWrap: "wrap" }}>
                <Button
                    variant="contained"
                    startIcon={<DownloadIcon />}
                    onClick={() => handleSave(badge)}
                    sx={{ textTransform: "none", px: 3 }}
                >
                    Save to device
                </Button>
                {npub && (
                    <Button
                        variant="outlined"
                        startIcon={<ContentCopyIcon />}
                        onClick={() => {
                            navigator.clipboard.writeText(npub);
                            showAlert("Public key copied", "success");
                        }}
                        sx={{ textTransform: "none", px: 3 }}
                    >
                        Copy npub
                    </Button>
                )}
            </Box>
        </Box>
    );
}
