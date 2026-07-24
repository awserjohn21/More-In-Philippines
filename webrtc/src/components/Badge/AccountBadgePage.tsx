import { useEffect, useState } from "react";
import axios from "axios";
import api from "../Utils/apiClient";
import { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";

/** Shape returned by GET /api/account/badge. */
interface AccountBadge {
    badge_image: string; // data:image/jpeg;base64,...
    badge_type: string;
    issued_at: string;
    badge_version: number;
}

/** Human-readable label per badge_type (server-side closed enum). */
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
        <div className="container py-5" style={{ maxWidth: 720 }}>
            <h2 className="mb-1">My Badge</h2>
            <p className="text-muted mb-4">
                Your MIL - Online credential — an attestation of your role and standing on this Host.
            </p>

            {state.status === "loading" && (
                <div className="d-flex align-items-center gap-2 text-muted">
                    <div className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                    <span>Loading your badge…</span>
                </div>
            )}

            {state.status === "pending" && (
                <div className="card border-warning">
                    <div className="card-body">
                        <h5 className="card-title">Badge pending</h5>
                        <p className="card-text mb-0">
                            You don&apos;t have a badge yet. If you recently applied as a lawyer, your
                            badge is issued once a Super Admin or Paralegal approves your application.
                            Check back after approval.
                        </p>
                    </div>
                </div>
            )}

            {state.status === "error" && (
                <div className="card border-danger">
                    <div className="card-body">
                        <h5 className="card-title">Couldn&apos;t load your badge</h5>
                        <p className="card-text mb-0">{state.message}</p>
                    </div>
                </div>
            )}

            {state.status === "ready" && (
                <div className="card shadow-sm">
                    <div className="card-body text-center">
                        <img
                            src={state.badge.badge_image}
                            alt={`${BADGE_LABELS[state.badge.badge_type] ?? state.badge.badge_type} badge`}
                            className="img-fluid rounded mb-3"
                            style={{ maxWidth: "100%", height: "auto" }}
                        />
                        <div className="d-flex flex-wrap justify-content-center gap-3 text-muted small mb-3">
                            <span>
                                <strong>Role:</strong>{" "}
                                {BADGE_LABELS[state.badge.badge_type] ?? state.badge.badge_type}
                            </span>
                            <span>
                                <strong>Issued:</strong>{" "}
                                {new Date(state.badge.issued_at).toLocaleDateString()}
                            </span>
                            <span>
                                <strong>Version:</strong> {state.badge.badge_version}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => handleSave(state.badge)}
                        >
                            Save to device
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
