import { useEffect, useState } from "react";
import { Box, Typography, Button, CircularProgress, Chip, Stack } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import axios from "axios";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/** Shape returned by GET /api/account/badge. */
interface AccountBadge {
    badge_image: string; // data:image/jpeg;base64,...
    badge_type: string;
    issued_at: string;
    badge_version: number;
}

const BADGE_LABELS: Record<string, string> = {
    lawyer: "Verified Lawyer",
    end_user: "End-User",
    tech_admin: "Tech Admin",
    paralegal: "Paralegal",
    super_admin: "Super Admin",
};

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
                    You don&apos;t have a badge yet. If you recently applied as a lawyer, your badge is
                    issued once a Super Admin or Paralegal approves your application. Check back after
                    approval.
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
    return (
        <Box sx={{ textAlign: "center" }}>
            <Box
                component="img"
                src={badge.badge_image}
                alt={`${BADGE_LABELS[badge.badge_type] ?? badge.badge_type} badge`}
                sx={{ maxWidth: "100%", height: "auto", borderRadius: 2, mb: 2 }}
            />
            <Stack
                direction="row"
                spacing={1}
                justifyContent="center"
                flexWrap="wrap"
                useFlexGap
                sx={{ mb: 2 }}
            >
                <Chip size="small" label={BADGE_LABELS[badge.badge_type] ?? badge.badge_type} color="primary" />
                <Chip size="small" variant="outlined" label={`Issued ${new Date(badge.issued_at).toLocaleDateString()}`} />
                <Chip size="small" variant="outlined" label={`Version ${badge.badge_version}`} />
            </Stack>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => handleSave(badge)}>
                Save to device
            </Button>
        </Box>
    );
}
