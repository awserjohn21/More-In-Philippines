import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
    Box,
    Container,
    Card,
    CardContent,
    Button,
    Chip,
    CircularProgress,
    Alert,
    Tabs,
    Tab,
    Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { FaFileAlt, FaCheck, FaTimes } from "react-icons/fa";
import api from "../../Utils/apiClient";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import { showAlert, showConfirm } from "../../Utils/AlertContext";

interface ApprovalRequest {
    id: number;
    lawyer_id: number;
    document1?: string | null;
    document2?: string | null;
    status: string;
    created_at: string | null;
    updated_at: string | null;
}

type StatusFilter = "pending" | "approved" | "rejected" | "all";

const STATUS_TABS: { key: StatusFilter; label: string; color: "warning" | "success" | "error" | "default" }[] = [
    { key: "pending", label: "Pending", color: "warning" },
    { key: "approved", label: "Approved", color: "success" },
    { key: "rejected", label: "Rejected", color: "error" },
    { key: "all", label: "All", color: "default" },
];

/** Admin page listing approval requests with approve/reject and document preview; filterable by status. */
export default function ApprovalRequests() {
    const navigate = useNavigate();
    const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [processingId, setProcessingId] = useState<number | null>(null);
    const [activeTab, setActiveTab] = useState<StatusFilter>("pending");

    /** Loads approvals on mount. */
    useEffect(() => {
        fetchApprovals();
    }, []);

    /** Fetches approval requests from API and updates state. */
    const fetchApprovals = async () => {
        try {
            setLoading(true);
            setError(null);
            const response = await api.get(`/db_api/approvals`);
            const incoming = Array.isArray(response.data)
                ? response.data
                : response.data?.approvals || [];
            setApprovals(incoming);
        } catch (err) {
            console.error("Error fetching approval requests:", err);
            setError("Failed to load approval requests. Please try again.");
        } finally {
            setLoading(false);
        }
    };

    /** Confirms then calls approve API and updates local state. */
    const handleApprove = async (approvalId: number) => {
        const confirmed = await showConfirm(
            "Approve Request?",
            "Are you sure you want to approve this request? This action cannot be undone.",
            "Approve",
            "Keep Pending"
        );

        if (!confirmed) return;

        try {
            setProcessingId(approvalId);
            await api.post(`/db_api/approvals/${approvalId}/approve`, {});
            setApprovals((prev) =>
                prev.map((item) =>
                    item.id === approvalId ? { ...item, status: "approved" } : item
                )
            );
            showAlert("Request approved successfully!", "success");
        } catch (err) {
            console.error("Error approving request:", err);
            showAlert("Failed to approve request. Please try again.", "danger");
        } finally {
            setProcessingId(null);
        }
    };

    /** Confirms then calls reject API and updates local state. */
    const handleReject = async (approvalId: number) => {
        const confirmed = await showConfirm(
            "Reject Request?",
            "Are you sure you want to reject this request? This action cannot be undone.",
            "Reject",
            "Keep Pending"
        );

        if (!confirmed) return;

        try {
            setProcessingId(approvalId);
            await api.post(`/db_api/approvals/${approvalId}/reject`);
            setApprovals((prev) =>
                prev.map((item) =>
                    item.id === approvalId ? { ...item, status: "rejected" } : item
                )
            );
            showAlert("Request rejected successfully!", "success");
        } catch (err) {
            console.error("Error rejecting request:", err);
            showAlert("Failed to reject request. Please try again.", "danger");
        } finally {
            setProcessingId(null);
        }
    };

    /** Fetches presigned URL for document key and opens in new tab. */
    const openDocument = async (fileKey: string) => {
        try {
            const url = await resolveDocumentUrl(fileKey);
            if (!url) {
                showAlert("Failed to load PDF.", "danger");
                return;
            }
            window.open(url, "_blank", "noopener, noreferrer");
        } catch (error) {
            console.error("Error fetching presigned URL:", error);
            showAlert("Unable to open document.", "danger");
        }
    };

    /** Returns count of approvals matching the given status filter. */
    const countFor = (status: StatusFilter) =>
        status === "all"
            ? approvals.length
            : approvals.filter((a) => a.status === status).length;

    const filtered =
        activeTab === "all"
            ? approvals
            : approvals.filter((a) => a.status === activeTab);

    const statusChipColor = (status: string): "success" | "error" | "warning" =>
        status === "approved" ? "success" : status === "rejected" ? "error" : "warning";

    return (
        <Container sx={{ py: 4 }}>
            {/* This route is not one of LawyerTopBar's tabs, so the top bar offers no
                way back to the dashboard from here. */}
            <Button
                startIcon={<ArrowBackIcon />}
                onClick={() => navigate("/admin/dashboard")}
                sx={{ mb: 2, textTransform: "none", color: "text.secondary" }}
            >
                Back to Dashboard
            </Button>

            <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
                <FaFileAlt size={24} style={{ marginRight: 8 }} color="var(--mui-palette-primary-main, #1976d2)" />
                <Typography variant="h5" sx={{ mb: 0 }}>Approval Requests</Typography>
            </Box>

            {/* Four tabs each carrying a count Chip come to ~468px. Non-scrollable Tabs
                set `overflowX: hidden` on their scroller, so without this the last tab is
                clipped with no way to reach it — the page does not even scroll to reveal it. */}
            <Tabs
                value={activeTab}
                onChange={(_, value: StatusFilter) => setActiveTab(value)}
                variant="scrollable"
                scrollButtons="auto"
                allowScrollButtonsMobile
                sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
            >
                {STATUS_TABS.map(({ key, label, color }) => (
                    <Tab
                        key={key}
                        value={key}
                        label={
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                {label}
                                <Chip
                                    label={countFor(key)}
                                    size="small"
                                    color={activeTab === key ? color : "default"}
                                />
                            </Box>
                        }
                    />
                ))}
            </Tabs>

            {loading ? (
                <Box sx={{ textAlign: 'center', py: 4 }}>
                    <CircularProgress />
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Loading requests...</Typography>
                </Box>
            ) : error ? (
                <Alert severity="error" sx={{ mb: 0 }}>
                    {error}
                    <Button size="small" onClick={fetchApprovals} sx={{ ml: 1 }}>
                        Retry
                    </Button>
                </Alert>
            ) : filtered.length === 0 ? (
                <Alert severity="info" sx={{ mb: 0 }}>
                    No {activeTab === "all" ? "" : activeTab} approval requests at this time.
                </Alert>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {filtered.map((request) => (
                        <Card key={request.id} variant="outlined">
                            <CardContent>
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1.5 }}>
                                    <Box>
                                        <Typography variant="subtitle1" sx={{ mb: 0.5 }}>Approval #{request.id}</Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            Submitted: {request.created_at ? new Date(request.created_at).toLocaleDateString() : "N/A"}
                                        </Typography>
                                        <Box sx={{ mt: 0.5, display: 'flex', gap: 1 }}>
                                            <Chip label={`Lawyer ID: ${request.lawyer_id}`} size="small" color="default" />
                                            <Chip label={request.status} size="small" color={statusChipColor(request.status)} />
                                        </Box>
                                    </Box>
                                </Box>

                                <Typography variant="body2" sx={{ mb: 1 }}>
                                    <strong>Document 1:</strong>{" "}
                                    {request.document1 ? (
                                        <Button
                                            variant="text"
                                            size="small"
                                            sx={{ p: 0, minWidth: 0, textTransform: 'none' }}
                                            onClick={() => request.document1 && openDocument(request.document1)}
                                        >
                                            View File
                                        </Button>
                                    ) : "N/A"}
                                </Typography>
                                <Typography variant="body2" sx={{ mb: 1 }}>
                                    <strong>Document 2:</strong>{" "}
                                    {request.document2 ? (
                                        <Button
                                            variant="text"
                                            size="small"
                                            sx={{ p: 0, minWidth: 0, textTransform: 'none' }}
                                            onClick={() => request.document2 && openDocument(request.document2)}
                                        >
                                            View File
                                        </Button>
                                    ) : "N/A"}
                                </Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.9rem" }}>
                                    Created: {request.created_at ? new Date(request.created_at).toLocaleString() : "N/A"}
                                    {"  |  "}
                                    Updated: {request.updated_at ? new Date(request.updated_at).toLocaleString() : "N/A"}
                                </Typography>

                                {request.status === "pending" && (
                                    <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
                                        <Button
                                            variant="contained"
                                            color="success"
                                            size="small"
                                            startIcon={<FaCheck />}
                                            onClick={() => handleApprove(request.id)}
                                            disabled={processingId === request.id}
                                            sx={{ textTransform: 'none' }}
                                        >
                                            {processingId === request.id ? "Processing..." : "Approve"}
                                        </Button>
                                        <Button
                                            variant="contained"
                                            color="error"
                                            size="small"
                                            startIcon={<FaTimes />}
                                            onClick={() => handleReject(request.id)}
                                            disabled={processingId === request.id}
                                            sx={{ textTransform: 'none' }}
                                        >
                                            {processingId === request.id ? "Processing..." : "Reject"}
                                        </Button>
                                    </Box>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                </Box>
            )}
        </Container>
    );
}
