import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Col, Container, Form, Row, Spinner } from "react-bootstrap";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { listScreeningSubmissions, updateScreeningDecision } from "./screeningApi";
import { ScreeningStatus, ScreeningSubmission } from "./types";

const STATUS_FILTERS: Array<{ label: string; value: ScreeningStatus | "all" }> = [
  { label: "Pending", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Rejected", value: "rejected" },
  { label: "All", value: "all" },
];

/** Lawyer queue page for reviewing Certificate of Indigency submissions. */
export default function LawyerScreeningQueuePage() {
  const [items, setItems] = useState<ScreeningSubmission[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [activeFilter, setActiveFilter] = useState<ScreeningStatus | "all">("pending");

  const loadQueue = async () => {
    try {
      setLoading(true);
      const data = await listScreeningSubmissions("lawyer", activeFilter === "all" ? undefined : activeFilter);
      setItems(data);
      setError(null);
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to fetch queue:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, [activeFilter]);

  const openDocument = async (fileKey: string) => {
    try {
      const result = await api.post<{ url?: string }>("/api/get_document", { key_file: fileKey });
      const url = result.data?.url;
      if (!url) {
        showAlert("Unable to fetch document preview URL.", "danger");
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      const message = extractApiError(err);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to open certificate image:", err);
    }
  };

  const decide = async (submissionId: number, status: "approved" | "rejected", reviewerNotes: string) => {
    const actionLabel = status === "approved" ? "Approve" : "Reject";
    const confirmed = await showConfirm(
      `${actionLabel} Submission?`,
      `This will mark the submission as ${status}.`,
      actionLabel,
      "Cancel"
    );

    if (!confirmed) return;

    try {
      setProcessingId(submissionId);
      const updated = await updateScreeningDecision(submissionId, {
        status,
        reviewer_notes: reviewerNotes.trim() || undefined,
      });

      setItems((prev) => prev.map((item) => (item.id === submissionId ? updated : item)));
      showAlert(`Submission ${status} successfully.`, "success");
    } catch (err) {
      const message = extractApiError(err);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to update decision:", err);
    } finally {
      setProcessingId(null);
    }
  };

  const counts = useMemo(() => {
    return {
      pending: items.filter((item) => item.status === "pending").length,
      approved: items.filter((item) => item.status === "approved").length,
      rejected: items.filter((item) => item.status === "rejected").length,
      all: items.length,
    };
  }, [items]);

  return (
    <Container className="py-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div>
          <h3 className="mb-1">Certificate Screening Queue</h3>
          <div className="text-muted">Placeholder mode: OCR and text classification are not yet active.</div>
        </div>
        <Button variant="outline-primary" onClick={loadQueue} disabled={loading}>
          Refresh
        </Button>
      </div>

      <div className="d-flex gap-2 flex-wrap mb-3">
        {STATUS_FILTERS.map((filter) => (
          <Button
            key={filter.value}
            variant={activeFilter === filter.value ? "primary" : "outline-secondary"}
            onClick={() => setActiveFilter(filter.value)}
          >
            {filter.label} ({counts[filter.value]})
          </Button>
        ))}
      </div>

      {error && <Alert variant="danger">{error}</Alert>}

      {loading ? (
        <div className="text-center py-5">
          <Spinner animation="border" />
        </div>
      ) : items.length === 0 ? (
        <Alert variant="info">No submissions found for this filter.</Alert>
      ) : (
        <Row className="g-3">
          {items.map((item) => (
            <QueueCard
              key={item.id}
              item={item}
              disabled={processingId === item.id}
              onOpen={openDocument}
              onDecide={decide}
            />
          ))}
        </Row>
      )}
    </Container>
  );
}

interface QueueCardProps {
  item: ScreeningSubmission;
  disabled: boolean;
  onOpen: (fileKey: string) => Promise<void>;
  onDecide: (submissionId: number, status: "approved" | "rejected", reviewerNotes: string) => Promise<void>;
}

function QueueCard({ item, disabled, onOpen, onDecide }: QueueCardProps) {
  const [reviewerNotes, setReviewerNotes] = useState<string>(item.reviewer_notes ?? "");

  return (
    <Col md={6} lg={4}>
      <Card className="h-100">
        <Card.Body>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <strong>Submission #{item.id}</strong>
            <Badge bg={item.status === "pending" ? "warning" : item.status === "approved" ? "success" : "danger"}>
              {item.status}
            </Badge>
          </div>
          <div className="small text-muted mb-1">Lawyer ID: {item.lawyer_id}</div>
          <div className="small text-muted mb-3">Created: {new Date(item.created_at).toLocaleString()}</div>

          <Button size="sm" variant="outline-primary" className="mb-3" onClick={() => onOpen(item.certificate_key)}>
            Open Certificate Image
          </Button>

          {item.status === "pending" ? (
            <>
              <Form.Group className="mb-3">
                <Form.Label>Reviewer Notes</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={3}
                  maxLength={500}
                  value={reviewerNotes}
                  onChange={(event) => setReviewerNotes(event.target.value)}
                  placeholder="Optional decision notes"
                />
              </Form.Group>

              <div className="d-flex gap-2">
                <Button
                  size="sm"
                  variant="success"
                  disabled={disabled}
                  onClick={() => onDecide(item.id, "approved", reviewerNotes)}
                >
                  {disabled ? "Saving..." : "Approve"}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={disabled}
                  onClick={() => onDecide(item.id, "rejected", reviewerNotes)}
                >
                  {disabled ? "Saving..." : "Reject"}
                </Button>
              </div>
            </>
          ) : (
            <Alert variant="secondary" className="mb-0 py-2">
              {item.reviewer_notes || "No reviewer notes provided."}
            </Alert>
          )}
        </Card.Body>
      </Card>
    </Col>
  );
}
