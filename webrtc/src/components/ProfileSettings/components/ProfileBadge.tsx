import { useEffect, useState } from "react";
import { Box, Typography, Button, CircularProgress, Chip, Stack, Alert } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import axios from "axios";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { BADGE_LABELS, pendingBadgeMessage } from "../../Badge/badgeCopy";
import { getActiveAuthContext } from "../../Utils/AuthContext";
import { publishProfileBadges } from "../../Utils/NostrUtilsMan";

/** Shape returned by GET /api/account/badge. */
interface AccountBadge {
    badge_image: string; // data:image/jpeg;base64,...
    badge_type: string;
    issued_at: string;
    badge_version: number;
    // Additive NIP-58 dual-publish (kind 30777 stays authoritative — see
    // nostr_badge.rs's module doc). Null whenever NIP-58 publishing was
    // skipped (env unset) or hasn't happened yet.
    nip58_award_event_id?: string | null;
    nip58_badge_coordinate?: string | null;
}

type LoadState =
    | { status: "loading" }
    | { status: "ready"; badge: AccountBadge }
    | { status: "pending" } // 404 — expected "not issued yet", not an error
    | { status: "error"; message: string };

/** Shape returned by GET /api/lawyers/badge_request — see services::badge_request
 *  on the backend for the full design (no dedicated table, layered on account_badges
 *  + audit_logs). Only fetched for lawyers, since that's the only role this
 *  self-service flow applies to (staff badges are auto-issued at login/invite). */
type BadgeRequestState =
    | { status: "not_requested" }
    | { status: "pending" }
    | { status: "rejected"; feedback: string | null }
    | { status: "active" };

/**
 * Badge panel for the Profile page. Fetches the authenticated caller's OWN badge
 * (server-scoped to their npub) and renders it with a save-to-device action. A
 * 404 is the expected "badge pending" state (e.g. a lawyer awaiting approval) and
 * is shown as an informational panel, never surfaced as an error alert.
 */
export default function ProfileBadge() {
    const [state, setState] = useState<LoadState>({ status: "loading" });
    const isLawyer = getActiveAuthContext() === "lawyer";
    const [requestState, setRequestState] = useState<BadgeRequestState | null>(null);
    const [requesting, setRequesting] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);
    const [nip58Publishing, setNip58Publishing] = useState(false);
    const [nip58Error, setNip58Error] = useState<string | null>(null);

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

    // Only relevant for lawyers — staff badges are auto-issued at login/invite,
    // so the request flow doesn't apply to them (see badgeCopy.ts's pendingBadgeMessage).
    useEffect(() => {
        if (state.status !== "pending" || !isLawyer) return;
        let cancelled = false;

        api
            .get<BadgeRequestState>("/api/lawyers/badge_request")
            .then((resp) => {
                if (!cancelled) setRequestState(resp.data);
            })
            .catch((err) => {
                if (cancelled) return;
                console.error("[ProfileBadge] failed to load badge request status:", err);
            });

        return () => {
            cancelled = true;
        };
    }, [state.status, isLawyer]);

    const submitBadgeRequest = async () => {
        setRequesting(true);
        setRequestError(null);
        try {
            await api.post("/api/lawyers/badge_request");
            setRequestState({ status: "pending" });
        } catch (err) {
            setRequestError(extractApiError(err));
        } finally {
            setRequesting(false);
        }
    };

    const handleAcceptNip58 = async (badge: AccountBadge) => {
        if (!badge.nip58_badge_coordinate) return;
        setNip58Publishing(true);
        setNip58Error(null);
        try {
            await publishProfileBadges([
                { coordinate: badge.nip58_badge_coordinate, awardEventId: badge.nip58_award_event_id },
            ]);
        } catch (err) {
            setNip58Error(err instanceof Error ? err.message : "Failed to publish to Nostr");
        } finally {
            setNip58Publishing(false);
        }
    };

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
                <Typography variant="body2" color="text.secondary" sx={{ mb: isLawyer ? 2 : 0 }}>
                    {pendingBadgeMessage()}
                </Typography>

                {isLawyer && requestError && (
                    <Alert severity="error" sx={{ mb: 2 }} onClose={() => setRequestError(null)}>
                        {requestError}
                    </Alert>
                )}

                {isLawyer && requestState?.status === "not_requested" && (
                    <Button variant="contained" onClick={submitBadgeRequest} disabled={requesting}>
                        {requesting ? "Requesting…" : "Request Badge"}
                    </Button>
                )}

                {isLawyer && requestState?.status === "pending" && (
                    <Typography variant="body2" color="text.secondary">
                        Your badge request is awaiting review.
                    </Typography>
                )}

                {isLawyer && requestState?.status === "rejected" && (
                    <Box>
                        {requestState.feedback && (
                            <Alert severity="warning" sx={{ mb: 2 }}>
                                {requestState.feedback}
                            </Alert>
                        )}
                        <Button variant="contained" onClick={submitBadgeRequest} disabled={requesting}>
                            {requesting ? "Requesting…" : "Request Again"}
                        </Button>
                    </Box>
                )}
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
                useFlexGap
                // justifyContent/flexWrap moved into sx: MUI v9's Stack overloads don't
                // accept them as top-level props, and sx applies the identical CSS.
                sx={{ mb: 2, justifyContent: "center", flexWrap: "wrap" }}
            >
                <Chip size="small" label={BADGE_LABELS[badge.badge_type] ?? badge.badge_type} color="primary" />
                <Chip size="small" variant="outlined" label={`Issued ${new Date(badge.issued_at).toLocaleDateString()}`} />
                <Chip size="small" variant="outlined" label={`Version ${badge.badge_version}`} />
            </Stack>
            <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => handleSave(badge)}>
                Save to device
            </Button>

            {badge.badge_type === "lawyer" && badge.nip58_badge_coordinate && (
                <Box sx={{ mt: 2 }}>
                    {nip58Error && (
                        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setNip58Error(null)}>
                            {nip58Error}
                        </Alert>
                    )}
                    <Button
                        variant="outlined"
                        onClick={() => handleAcceptNip58(badge)}
                        disabled={nip58Publishing}
                    >
                        {nip58Publishing ? "Publishing…" : "Accept & Publish to Nostr"}
                    </Button>
                    <Typography variant="caption" display="block" color="text.secondary" sx={{ mt: 1 }}>
                        Makes your badge visible in other Nostr apps (e.g. Damus, Amethyst).
                    </Typography>
                </Box>
            )}
        </Box>
    );
}
