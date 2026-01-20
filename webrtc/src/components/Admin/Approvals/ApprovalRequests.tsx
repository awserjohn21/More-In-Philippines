import { useState, useEffect } from "react";
import { Accordion, Card, ListGroup, Button, Badge, Spinner, Alert } from "react-bootstrap";
import { FaFileAlt, FaCheck, FaTimes } from "react-icons/fa";
import axios from "axios";

import { API_URL } from "../../../config/api";

interface ApprovalRequest {
    id: number;
    lawyer_id: number;
    document1: string | null;
    document2: string | null;
    status: string;
    created_at: string | null;
    updated_at: string | null;
}

export default function ApprovalRequests() {
    const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [processingId, setProcessingId] = useState<number | null>(null);

    useEffect(() => {
        fetchApprovals();
    }, []);

    const fetchApprovals = async () => {
        try {
            setLoading(true);
            setError(null);
            const response = await axios.get(`${API_URL}/db_api/approvals`, {
                withCredentials: true,
            });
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

    const handleApprove = async (approvalId: number) => {
        try {
            setProcessingId(approvalId);
            await axios.post(
                `${API_URL}/db_api/approvals/${approvalId}/approve`,
                {},
                { withCredentials: true }
            );
            setApprovals((prev) => prev.filter((item) => item.id !== approvalId));
            alert("Request approved successfully!");
        } catch (err) {
            console.error("Error approving request:", err);
            alert("Failed to approve request. Please try again.");
        } finally {
            setProcessingId(null);
        }
    };

    const handleReject = async (approvalId: number) => {
        try {
            setProcessingId(approvalId);
            await axios.post(
                `${API_URL}/db_api/approvals/${approvalId}/reject`,
                {},
                { withCredentials: true }
            );
            setApprovals((prev) => prev.filter((item) => item.id !== approvalId));
            alert("Request rejected successfully!");
        } catch (err) {
            console.error("Error rejecting request:", err);
            alert("Failed to reject request. Please try again.");
        } finally {
            setProcessingId(null);
        }
    };

    return (
        <Accordion.Item eventKey="3" className="border rounded-3">
            <Accordion.Header className="pe-4 fw-semibold">
                <div className="d-flex align-items-center">
                    <FaFileAlt size={20} className="me-2 text-primary" />
                    Approval Requests
                    {approvals.length > 0 && (
                        <Badge bg="danger" className="ms-2">
                            {approvals.length}
                        </Badge>
                    )}
                </div>
            </Accordion.Header>

            <Accordion.Body className="bg-light">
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
                ) : approvals.length === 0 ? (
                    <Alert variant="info" className="mb-0">
                        No pending approval requests at this time.
                    </Alert>
                ) : (
                    <ListGroup>
                        {approvals.map((request) => (
                            <ListGroup.Item key={request.id} className="mb-3 border rounded">
                                <Card className="border-0">
                                    <Card.Body>
                                        <div className="d-flex justify-content-between align-items-start mb-3">
                                            <div>
                                                <h5 className="mb-1">Approval #{request.id}</h5>
                                                <small className="text-muted">
                                                    Submitted:{" "}
                                                    {request.created_at
                                                        ? new Date(request.created_at).toLocaleDateString()
                                                        : "N/A"}
                                                </small>
                                                <div className="mt-1">
                                                    <Badge bg="secondary" className="me-2">
                                                        Lawyer ID: {request.lawyer_id}
                                                    </Badge>
                                                    <Badge bg={request.status === "approved" ? "success" : request.status === "rejected" ? "danger" : "warning"}>
                                                        Status: {request.status}
                                                    </Badge>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="mb-2">
                                            <strong>Document 1:</strong>{" "}
                                            {request.document1 || "N/A"}
                                        </div>
                                        <div className="mb-2">
                                            <strong>Document 2:</strong>{" "}
                                            {request.document2 || "N/A"}
                                        </div>
                                        <div className="mb-2">
                                            <strong>Status:</strong> {request.status}
                                        </div>
                                        <div className="text-muted" style={{ fontSize: "0.9rem" }}>
                                            Created:{" "}
                                            {request.created_at
                                                ? new Date(request.created_at).toLocaleString()
                                                : "N/A"}
                                            {"  |  "}
                                            Updated:{" "}
                                            {request.updated_at
                                                ? new Date(request.updated_at).toLocaleString()
                                                : "N/A"}
                                        </div>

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
                                    </Card.Body>
                                </Card>
                            </ListGroup.Item>
                        ))}
                    </ListGroup>
                )}
            </Accordion.Body>
        </Accordion.Item>
    );
}
