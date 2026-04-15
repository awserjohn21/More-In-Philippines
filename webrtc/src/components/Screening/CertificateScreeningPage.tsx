import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Col, Container, Form, Row, Spinner } from "react-bootstrap";
import { SimplePool } from "nostr-tools";
import { nip19 } from "nostr-tools";
import { showAlert } from "../Utils/AlertContext";
import { getAiDisplayCompact } from "./aiClassificationDisplay";
import { extractApiError } from "../Utils/apiClient";
import { createScreeningSubmission, fetchLawyers, listScreeningSubmissions, uploadScreeningImage } from "./screeningApi";
import { LawyerOption, ScreeningSubmission } from "./types";

const ALLOWED_TYPES = ["image/png", "image/jpeg"];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Client page for submitting Certificate of Indigency images and viewing review status. */
export default function CertificateScreeningPage() {
  const [lawyerId, setLawyerId] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState<boolean>(false);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [submissions, setSubmissions] = useState<ScreeningSubmission[]>([]);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [loadingLawyers, setLoadingLawyers] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const previewUrl = useMemo(() => {
    if (!file) return null;
    return URL.createObjectURL(file);
  }, [file]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const loadSubmissions = async () => {
    try {
      setLoadingList(true);
      const data = await listScreeningSubmissions("client");
      setSubmissions(data);
      setError(null);
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to load submissions:", err);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    const loadAndEnrichLawyers = async () => {
      try {
        // Phase A: Fetch and display raw lawyer data immediately
        const data = await fetchLawyers();
        setLawyers(data);
        setLoadingLawyers(false);

        // Phase B: Enrich with Nostr kind-0 metadata progressively
        const pool = new SimplePool();
        const relays = [
          "wss://relay.damus.io",
          "wss://eden.nostr.land",
          "wss://nos.lol",
          "wss://nostr.wine",
          "wss://nostr.bitcoiner.social",
          "wss://feeds.nostr.band",
          "wss://relay.snort.social",
          "wss://nostr.oxtr.dev",
          "wss://purplerelay.com",
        ];

        try {
          // Convert npubs to hex pubkeys for querying
          const authors = data
            .map((lawyer) => {
              try {
                const { type, data: pubkey } = nip19.decode(lawyer.npub);
                return type === "npub" ? pubkey : null;
              } catch (error) {
                console.error("[CertificateScreeningPage] Error decoding npub:", lawyer.npub, error);
                return null;
              }
            })
            .filter((pubkey) => pubkey !== null) as string[];

          if (authors.length === 0) {
            console.log("[CertificateScreeningPage] No valid npubs to query");
            pool.close(relays);
            return;
          }

          // Query all user profiles at once
          const sub = pool.subscribeMany(relays, { kinds: [0], authors }, {
            onevent: (metaEvent) => {
              try {
                const meta = JSON.parse(metaEvent.content);

                // Find the corresponding lawyer by matching pubkey
                const matchingLawyer = data.find((lawyer) => {
                  try {
                    const { data: pubkey } = nip19.decode(lawyer.npub);
                    return pubkey === metaEvent.pubkey;
                  } catch {
                    return false;
                  }
                });

                if (matchingLawyer) {
                  setLawyers((prevLawyers) =>
                    prevLawyers.map((lawyer) => {
                      if (lawyer.id === matchingLawyer.id) {
                        return {
                          ...lawyer,
                          name: meta.displayName || meta.name || meta.username,
                        };
                      }
                      return lawyer;
                    })
                  );
                }
              } catch (error) {
                console.error("[CertificateScreeningPage] Error parsing metadata:", error);
              }
            },
            oneose: () => {
              console.log("[CertificateScreeningPage] Profile metadata fetch completed");
              sub.close();
            },
          });

          // Auto-close subscription and pool after timeout
          setTimeout(() => {
            sub.close();
            pool.close(relays);
          }, 10000);
        } catch (error) {
          console.error("[CertificateScreeningPage] Error fetching Nostr profiles:", error);
          pool.close(relays);
        }
      } catch (err) {
        console.error("[CertificateScreeningPage] failed to load lawyers:", err);
        setLoadingLawyers(false);
      }
    };

    loadAndEnrichLawyers();
  }, []);

  useEffect(() => {
    loadSubmissions();
    const interval = window.setInterval(() => {
      void loadSubmissions();
    }, 30000);

    return () => window.clearInterval(interval);
  }, []);

  const onSelectFile = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    if (!selected) {
      setFile(null);
      return;
    }

    if (!ALLOWED_TYPES.includes(selected.type)) {
      showAlert("Only JPG and PNG files are allowed for now.", "warning");
      setFile(null);
      event.target.value = "";
      return;
    }

    if (selected.size > MAX_FILE_BYTES) {
      showAlert("File is too large. Maximum size is 10 MB.", "warning");
      setFile(null);
      event.target.value = "";
      return;
    }

    setFile(selected);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!file) {
      showAlert("Please upload a Certificate of Indigency image.", "warning");
      return;
    }

    const parsedLawyerId = Number(lawyerId);
    if (!parsedLawyerId || Number.isNaN(parsedLawyerId)) {
      showAlert("Please provide a valid Lawyer ID.", "warning");
      return;
    }

    try {
      setUploading(true);
      setError(null);

      const certificateKey = await uploadScreeningImage(file);
      const created = await createScreeningSubmission({
        lawyer_id: parsedLawyerId,
        certificate_key: certificateKey,
        note: note.trim() || undefined,
      });

      setSubmissions((prev) => [created, ...prev]);
      setFile(null);
      setNote("");
      setLawyerId("");
      showAlert("Certificate submitted. Status is now Pending review.", "success");
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to submit screening request:", err);
    } finally {
      setUploading(false);
    }
  };

  const pendingCount = submissions.filter((submission) => submission.status === "pending").length;

  return (
    <Container className="py-4">
      <Row className="g-4">
        <Col lg={7}>
          <Card>
            <Card.Body>
              <h3 className="mb-2">Screening for Certificate of Indigency</h3>
              <p className="text-muted mb-4">
                Upload a clear image of your Barangay-issued Certificate of Indigency. Submissions will stay in pending review until lawyer validation.
              </p>

              <Form onSubmit={onSubmit}>
                <Form.Group className="mb-3">
                  <Form.Label>Assign to Lawyer</Form.Label>
                  {loadingLawyers ? (
                    <div className="d-flex align-items-center gap-2 text-muted">
                      <Spinner animation="border" size="sm" />
                      <span>Loading lawyers...</span>
                    </div>
                  ) : (
                    <Form.Select
                      value={lawyerId}
                      onChange={(event) => setLawyerId(event.target.value)}
                      disabled={uploading}
                    >
                      <option value="">Select a lawyer</option>
                      {lawyers.map((lawyer) => {
                        const displayName =
                          lawyer.name ??
                          (lawyer.npub.length > 16
                            ? `${lawyer.npub.slice(0, 10)}...${lawyer.npub.slice(-6)}`
                            : lawyer.npub);
                        return (
                          <option key={lawyer.id} value={lawyer.id}>
                            {displayName} (ID: {lawyer.id})
                          </option>
                        );
                      })}
                    </Form.Select>
                  )}
                </Form.Group>

                <Form.Group className="mb-3">
                  <Form.Label>Certificate Image (JPG or PNG)</Form.Label>
                  <Form.Control
                    type="file"
                    accept="image/png,image/jpeg"
                    disabled={uploading}
                    onChange={onSelectFile}
                  />
                  <Form.Text className="text-muted">Max size: 10 MB. Ensure text is readable before uploading.</Form.Text>
                </Form.Group>

                {previewUrl && (
                  <div className="mb-3">
                    <img
                      src={previewUrl}
                      alt="Certificate preview"
                      className="img-fluid rounded border"
                      style={{ maxHeight: "320px", objectFit: "contain" }}
                    />
                  </div>
                )}

                <Form.Group className="mb-3">
                  <Form.Label>Notes for reviewer (optional)</Form.Label>
                  <Form.Control
                    as="textarea"
                    rows={3}
                    maxLength={500}
                    value={note}
                    disabled={uploading}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Add any context that can help lawyer review this document."
                  />
                </Form.Group>

                {error && <Alert variant="danger">{error}</Alert>}

                <Button type="submit" disabled={!file || uploading}>
                  {uploading ? (
                    <>
                      <Spinner animation="border" size="sm" className="me-2" />
                      Submitting...
                    </>
                  ) : (
                    "Submit for Screening"
                  )}
                </Button>
              </Form>
            </Card.Body>
          </Card>
        </Col>

        <Col lg={5}>
          <Card>
            <Card.Body>
              <h5 className="mb-3">Your Submission Status</h5>
              <p className="text-muted mb-3">Pending submissions: <strong>{pendingCount}</strong></p>

              {loadingList ? (
                <div className="text-center py-3">
                  <Spinner animation="border" size="sm" />
                  <div className="small text-muted mt-2">Loading submissions...</div>
                </div>
              ) : submissions.length === 0 ? (
                <Alert variant="info" className="mb-0">No submissions yet.</Alert>
              ) : (
                submissions.map((submission) => (
                  <div key={submission.id} className="border rounded p-3 mb-2">
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <strong>Submission #{submission.id}</strong>
                      <Badge bg={submission.status === "pending" ? "warning" : submission.status === "approved" ? "success" : "danger"}>
                        {submission.status}
                      </Badge>
                    </div>
                    <div className="small text-muted">Lawyer ID: {submission.lawyer_id}</div>
                    <div className="small text-muted">Created: {new Date(submission.created_at).toLocaleString()}</div>
                    <div className="mt-2 small">
                      <strong>AI: </strong>
                      {(!submission.processing_state || submission.processing_state === "queued") && (
                        <Badge bg="secondary">Queued</Badge>
                      )}
                      {submission.processing_state === "running" && (
                        <Badge bg="secondary">
                          <Spinner animation="border" size="sm" className="me-1" />
                          Analysing…
                        </Badge>
                      )}
                      {submission.processing_state === "completed" && submission.classification_label && (() => {
                        const { variant, message } = getAiDisplayCompact(submission.classification_label, submission.classification_confidence);
                        return <Badge bg={variant}>{message}</Badge>;
                      })()}
                      {submission.processing_state === "failed" && (
                        <Badge bg="danger">AI check failed</Badge>
                      )}
                    </div>
                    {submission.reviewer_notes && (
                      <Alert variant="secondary" className="mt-2 mb-0 py-2">
                        Reviewer note: {submission.reviewer_notes}
                      </Alert>
                    )}
                  </div>
                ))
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>
    </Container>
  );
}
