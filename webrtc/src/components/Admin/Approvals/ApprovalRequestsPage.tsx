import { useState, useEffect } from "react";
import { Container, Card, ListGroup, Button, Badge, Spinner, Alert, Nav } from "react-bootstrap";
import { FaFileAlt, FaCheck, FaTimes } from "react-icons/fa";
import api from "../../Utils/apiClient";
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

const STATUS_TABS: { key: StatusFilter; label: string; variant: string }[] = [
    { key: "pending", label: "Pending", variant: "warning" },
    { key: "approved", label: "Approved", variant: "success" },
    { key: "rejected", label: "Rejected", variant: "danger" },
    { key: "all", label: "All", variant: "secondary" },
];

/** Admin page listing approval requests with approve/reject and document preview; filterable by status. */
export default function ApprovalRequests() {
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
            const res = await api.post(`/api/get_document`, { key_file: fileKey });
            const presignedUrl = res.data?.url;
            if (!presignedUrl) {
                showAlert("Failed to load PDF.", "danger");
                return;
            }
            window.open(presignedUrl, "_blank", "noopener, noreferrer");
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

    return (
        <Container className="py-4">
            {/* Header */}
            <div className="d-flex align-items-center mb-3">
                <FaFileAlt size={24} className="me-2 text-primary" />
                <h2 className="mb-0">Approval Requests</h2>
            </div>

            {/* Status Tabs */}
            <Nav variant="tabs" className="mb-3">
                {STATUS_TABS.map(({ key, label, variant }) => (
                    <Nav.Item key={key}>
                        <Nav.Link
                            active={activeTab === key}
                            onClick={() => setActiveTab(key)}
                            className="d-flex align-items-center gap-2"
                        >
                            {label}
                            <Badge bg={activeTab === key ? variant : "secondary"}>
                                {countFor(key)}
                            </Badge>
                        </Nav.Link>
                    </Nav.Item>
                ))}
            </Nav>

            {/* Content */}
            {loading ? (
                <div className="text-center py-4">
                    <Spinner animation="border" variant="primary" />
                    <p className="mt-2 text-muted">Loading requests...</p>
                </div>
            ) : error ? (
                <Alert variant="danger" className="mb-0">
                    {error}
                    <Button
                        variant="link"
                        size="sm"
                        onClick={fetchApprovals}
                        className="ms-2"
                    >
                        Retry
                    </Button>
                </Alert>
            ) : filtered.length === 0 ? (
                <Alert variant="info" className="mb-0">
                    No {activeTab === "all" ? "" : activeTab} approval requests at this time.
                </Alert>
            ) : (
                <ListGroup>
                    {filtered.map((request) => (
                        <ListGroup.Item key={request.id} className="mb-3 border rounded">
                            <Card className="border-0">
                                <Card.Body>
                                    <div className="d-flex justify-content-between align-items-start mb-3">
                                        <div>
                                            <h5 className="mb-1">Approval #{request.id}</h5>
                                            <small className="text-muted">
                                                Submitted: {request.created_at ? new Date(request.created_at).toLocaleDateString() : "N/A"}
                                            </small>
                                            <div className="mt-1">
                                                <Badge bg="secondary" className="me-2">
                                                    Lawyer ID: {request.lawyer_id}
                                                </Badge>
                                                <Badge
                                                    bg={
                                                        request.status === "approved"
                                                            ? "success"
                                                            : request.status === "rejected"
                                                                ? "danger"
                                                                : "warning"
                                                    }
                                                >
                                                    {request.status}
                                                </Badge>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mb-2">
                                        <strong>Document 1:</strong>{" "}
                                        {request.document1 ? (
                                            <Button
                                                variant="link"
                                                className="p-0"
                                                onClick={() => request.document1 && openDocument(request.document1)}
                                            >
                                                View File
                                            </Button>
                                        ) : "N/A"}
                                    </div>
                                    <div className="mb-2">
                                        <strong>Document 2:</strong>{" "}
                                        {request.document2 ? (
                                            <Button
                                                variant="link"
                                                className="p-0"
                                                onClick={() => request.document2 && openDocument(request.document2)}
                                            >
                                                View File
                                            </Button>
                                        ) : "N/A"}
                                    </div>
                                    <div className="text-muted" style={{ fontSize: "0.9rem" }}>
                                        Created: {request.created_at ? new Date(request.created_at).toLocaleString() : "N/A"}
                                        {"  |  "}
                                        Updated: {request.updated_at ? new Date(request.updated_at).toLocaleString() : "N/A"}
                                    </div>

                                    {/* Action buttons — only shown for pending */}
                                    {request.status === "pending" && (
                                        <div className="d-flex gap-2 mt-3">
                                            <Button
                                                variant="success"
                                                size="sm"
                                                onClick={() => handleApprove(request.id)}
                                                disabled={processingId === request.id}
                                            >
                                                <FaCheck className="me-1" />
                                                {processingId === request.id ? "Processing..." : "Approve"}
                                            </Button>
                                            <Button
                                                variant="danger"
                                                size="sm"
                                                onClick={() => handleReject(request.id)}
                                                disabled={processingId === request.id}
                                            >
                                                <FaTimes className="me-1" />
                                                {processingId === request.id ? "Processing..." : "Reject"}
                                            </Button>
                                        </div>
                                    )}
                                </Card.Body>
                            </Card>
                        </ListGroup.Item>
                    ))}
                </ListGroup>
            )}
        </Container>
    );
}
