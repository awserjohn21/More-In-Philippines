// The signed-in person's platform badge: a lawyer sees the badge image with save, copy and Nostr
// publish; the Host and paralegals see it as an ID card on My Badge. It goes wrong as "Badge
// pending" for someone already approved, "Couldn't load your badge", or a missing version list.
// This runs when a lawyer opens their Profile badge, or a Host or paralegal opens My Badge.

import { useEffect, useState } from "react";
import { Box, Typography, Button, Card, CircularProgress, Alert } from "@mui/material";
import DownloadIcon from "@mui/icons-material/Download";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import axios from "axios";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useTokenState } from "../../States/AuthStates";
import { BADGE_LABELS, pendingBadgeMessage } from "../../Badge/badgeCopy";
import { getActiveAuthContext } from "../../Utils/AuthContext";
import { publishProfileBadges } from "../../Utils/NostrUtilsMan";
import { useProductName } from "../../States/BrandingState";
import { StatusPill } from "../../SuperAdmin/hostChrome";
import BadgeIdCard from "./BadgeIdCard";

/** One row of GET /api/account/badge/history: a version and when it was issued. */
interface BadgeVersion {
    version: number | null;
    issued_at: string;
}

type HistoryState =
    | { status: "closed" }
    | { status: "loading" }
    | { status: "ready"; items: BadgeVersion[] }
    | { status: "error" };

/** What a staff badge vouches for, in the holder's terms. */
const BADGE_MEANING: Record<string, string> = {
    host: "It shows you are the Host of this deployment.",
    paralegal: "It shows you are a paralegal on this deployment.",
};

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
 *
 * `layout="page"` is the Host dashboard's My Badge tab (Host and paralegals): the badge drawn
 * as an ID card from its data, with no image and no download, beside a "What this badge is"
 * panel and its earlier versions. The lawyer Profile tab keeps the
 * default card, which carries the Nostr publish step staff badges never have.
 */
export default function ProfileBadge({ layout = "card" }: { layout?: "card" | "page" } = {}) {
    const productName = useProductName();
    // File name follows the instance's own name, e.g. "main-org-lawyer-badge.jpg".
    const productSlug = productName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "moreinlaw";
    const [state, setState] = useState<LoadState>({ status: "loading" });
    const npub = useTokenState((s) => s.npub);
    const isLawyer = getActiveAuthContext() === "lawyer";
    const [requestState, setRequestState] = useState<BadgeRequestState | null>(null);
    const [requesting, setRequesting] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);
    const [nip58Publishing, setNip58Publishing] = useState(false);
    const [nip58Error, setNip58Error] = useState<string | null>(null);
    const [history, setHistory] = useState<HistoryState>({ status: "closed" });

    const toggleHistory = async () => {
        if (history.status !== "closed") {
            setHistory({ status: "closed" });
            return;
        }
        setHistory({ status: "loading" });
        try {
            const resp = await api.get<{ items: BadgeVersion[] }>("/api/account/badge/history");
            setHistory({ status: "ready", items: resp.data.items });
        } catch (err) {
            console.error("[ProfileBadge] failed to load badge history:", err);
            setHistory({ status: "error" });
        }
    };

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
        link.download = `${productSlug}-${badge.badge_type}-badge.jpg`;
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
    const label = BADGE_LABELS[badge.badge_type] ?? badge.badge_type;
    const meta: [string, string][] = [
        ["Issued", new Date(badge.issued_at).toLocaleDateString()],
        ["Version", String(badge.badge_version)],
        ["Role", label],
    ];

    const badgeCard = (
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
    );

    const actions = (
            <Box sx={{ display: "flex", gap: 1.25, mt: 2, flexWrap: "wrap", alignItems: "center" }}>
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
    );

    if (layout === "page") {
        const panelSx = { p: 2.25, border: "1px solid", borderColor: "divider", borderRadius: 2 } as const;
        return (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3, alignItems: "flex-start" }}>
                <Box sx={{ flex: "3 1 480px", minWidth: 0 }}>
                    <BadgeIdCard
                        badgeType={badge.badge_type}
                        label={label}
                        issuedAt={badge.issued_at}
                        version={badge.badge_version}
                        npub={npub}
                    />
                </Box>
                <Box sx={{ flex: "2 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <Card component="section" aria-label="What this badge is" elevation={0} sx={panelSx}>
                        <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.35rem", fontWeight: 600, mb: 1 }}>
                            What this badge is
                        </Typography>
                        <Typography variant="body2" sx={{ mb: 1 }}>
                            {BADGE_MEANING[badge.badge_type] ?? `It shows your role on this deployment: ${label}.`}{" "}
                            It is issued by this server and kept here.
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            Staff badges are never published to Nostr. Only approved lawyers&apos; badges are,
                            so other apps can check them.
                        </Typography>
                    </Card>

                    <Card elevation={0} sx={panelSx}>
                        <Button
                            fullWidth
                            color="inherit"
                            onClick={toggleHistory}
                            aria-expanded={history.status !== "closed"}
                            sx={{ justifyContent: "space-between", textTransform: "none", fontSize: "0.95rem", minHeight: 44, px: 0 }}
                        >
                            Earlier versions
                            <span aria-hidden>{history.status === "closed" ? "▾" : "▴"}</span>
                        </Button>
                        {history.status === "loading" && <CircularProgress size={18} sx={{ mt: 1 }} />}
                        {history.status === "error" && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                                Couldn&apos;t load earlier versions. Try again in a moment.
                            </Typography>
                        )}
                        {history.status === "ready" && (
                            <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
                                {history.items.length === 0 && (
                                    <Typography component="li" variant="body2" color="text.secondary" sx={{ pt: 1 }}>
                                        No earlier versions recorded.
                                    </Typography>
                                )}
                                {history.items.map((v) => (
                                    <Box
                                        component="li"
                                        key={`${v.version}-${v.issued_at}`}
                                        sx={{
                                            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1,
                                            py: 1.1, borderTop: "1px solid", borderColor: "divider",
                                        }}
                                    >
                                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                                            <Typography variant="body2">Version {v.version ?? "?"}</Typography>
                                            {v.version === badge.badge_version
                                                ? <StatusPill halves={[{ text: "Current", tone: "success", icon: "check" }]} />
                                                : <StatusPill halves={[{ text: "Replaced", tone: "plain" }]} />}
                                        </Box>
                                        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                                            {new Date(v.issued_at).toLocaleDateString()}
                                        </Typography>
                                    </Box>
                                ))}
                            </Box>
                        )}
                    </Card>
                </Box>
            </Box>
        );
    }

    return (
        <Box sx={{ maxWidth: 820 }}>
            {badgeCard}
            {actions}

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
                        sx={{ textTransform: "none", px: 3 }}
                    >
                        {nip58Publishing ? "Publishing…" : "Accept & Publish to Nostr"}
                    </Button>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
                        Makes your badge visible in other Nostr apps (e.g. Damus, Amethyst).
                    </Typography>
                </Box>
            )}
        </Box>
    );
}
