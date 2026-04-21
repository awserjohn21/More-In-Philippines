import React, { useEffect, useRef, useState } from "react";
import { Container, Row, Col, Spinner, Button } from "react-bootstrap";
import * as faceapi from "face-api.js";

import { SignupProps } from "../../../Props/SignupProps";
import { useAffidavitState, useIdState, useProfileState } from "../../../States/AuthStates";
import { getAffidavitSubmission } from "../../../Screening/affidavitApi";
import { AffidavitScreeningSubmission } from "../../../Screening/affidavitTypes";

type Phase = "polling" | "result" | "failed";

const AffidavitScreening = ({ onNext, onPrev }: SignupProps) => {
    const { formData: affidavitData } = useAffidavitState((state) => state);
    const { formData: idData } = useIdState((state) => state);
    const { setFormData: setProfileData } = useProfileState((state) => state);

    const [phase, setPhase] = useState<Phase>("polling");
    const [submission, setSubmission] = useState<AffidavitScreeningSubmission | null>(null);
    const [headshotUrl, setHeadshotUrl] = useState<string>("");
    const [error, setError] = useState("");
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // ── Poll for screening results ────────────────────────────────────────

    useEffect(() => {
        const poll = async () => {
            try {
                const submissionId = affidavitData.submissionId;
                if (!submissionId) return;
                const latest = await getAffidavitSubmission(submissionId);

                if (latest.processing_state === "completed") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);

                    if (latest.classification_label === "affidavit_compliant") {
                        // Extract headshot from ID card
                        await extractHeadshot();
                        setPhase("result");
                    } else {
                        setPhase("failed");
                    }
                } else if (latest.processing_state === "failed") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);
                    setPhase("failed");
                    setError("Screening processing failed. Please try again.");
                } else {
                    // Still queued or running — update submission so the checklist
                    // renders amber “Checking…” spinners as soon as compliance_fields
                    // is populated (written when the worker marks the job as 'running').
                    setSubmission(latest);
                }
            } catch (err) {
                console.error("Polling error:", err);
            }
        };

        pollRef.current = setInterval(poll, 3000);
        poll(); // immediate first check

        return () => {
            if (pollRef.current) clearInterval(pollRef.current);
        };
    }, []);

    // ── Headshot extraction via face-api.js ───────────────────────────────

    const extractHeadshot = async (): Promise<void> => {
        const idCardBase64 = idData.id;
        if (!idCardBase64) {
            console.error("No ID card image found in state");
            return;
        }

        // Load models
        await faceapi.nets.ssdMobilenetv1.loadFromUri("/models");
        await faceapi.nets.faceLandmark68Net.loadFromUri("/models");

        // Create image element
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.src = idCardBase64;
            el.onload = () => resolve(el);
            el.onerror = reject;
        });

        // Detect face
        const detection = await faceapi.detectSingleFace(img).withFaceLandmarks();
        if (!detection) {
            console.warn("No face detected in ID card — using full image as profile pic");
            setHeadshotUrl(idCardBase64);
            saveProfilePic(idCardBase64);
            return;
        }

        // Crop face with padding
        const box = detection.detection.box;
        const padding = 0.3;
        const padX = box.width * padding;
        const padY = box.height * padding;

        const x = Math.max(0, box.x - padX);
        const y = Math.max(0, box.y - padY);
        const w = Math.min(img.width - x, box.width + padX * 2);
        const h = Math.min(img.height - y, box.height + padY * 2);

        // Draw cropped face to canvas
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            setHeadshotUrl(idCardBase64);
            saveProfilePic(idCardBase64);
            return;
        }

        ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
        const croppedBase64 = canvas.toDataURL("image/jpeg", 0.9);
        setHeadshotUrl(croppedBase64);
        saveProfilePic(croppedBase64);
    };

    const saveProfilePic = (base64: string) => {
        // Convert base64 to File and store in useProfileState
        fetch(base64)
            .then((r) => r.blob())
            .then((blob) => {
                const file = new File([blob], "headshot.jpg", { type: "image/jpeg" });
                setProfileData("profilePic", file);
            });
    };

    // ── Compliance fields display ─────────────────────────────────────────

    const renderComplianceFields = () => {
        const fields = submission?.compliance_fields;
        // null means either not yet started or the job failed without producing results —
        // don't render the checklist in either case.
        if (!fields) return null;
        const labels: Record<string, string> = {
            opening_declaration: "Opening Declaration",
            clause_1_identity:   "Para 1: Identity (IBP Card)",
            clause_2_standing:   "Para 2: Active Standing",
            clause_3_purpose:    "Para 3: Purpose",
            clause_4_oath:       "Para 4: Oath / Affirmation",
            closing:             "Closing (IN WITNESS WHEREOF)",
            signature_block:     "Signature Block (Affiant)",
            notary_jurat:        "Notary Jurat (Subscribed & Sworn)",
            notary_registry:     "Notarial Registry (Doc./Page/Book No.)",
        };

        return (
            <ul className="list-group mb-3">
                {Object.entries(labels).map(([key, label]) => {
                    const val = fields?.[key] ?? null;
                    let itemClass = "list-group-item-warning"; // null → still checking
                    let icon: React.ReactNode = (
                        <Spinner animation="border" size="sm" role="status" aria-label="checking" />
                    );
                    if (val === true)  { itemClass = "list-group-item-success"; icon = <span aria-label="passed">✓</span>; }
                    if (val === false) { itemClass = "list-group-item-danger";  icon = <span aria-label="failed">✗</span>; }

                    return (
                        <li
                            key={key}
                            className={`list-group-item d-flex justify-content-between align-items-center ${itemClass}`}
                        >
                            <span>{label}</span>
                            {icon}
                        </li>
                    );
                })}
            </ul>
        );
    };

    // ── Render ────────────────────────────────────────────────────────────

    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row className="w-100 justify-content-center">
                <Col xs={12} md={10} lg={8} xl={6} className="border border-dark rounded p-4">
                    <h3 className="text-center mb-3">Affidavit Screening</h3>

                    {error && <div className="alert alert-danger">{error}</div>}

                    {/* ── Polling ── */}
                    {phase === "polling" && (
                        <div className="text-center py-4">
                            <Spinner animation="border" />
                            <p className="mt-3">
                                Screening your affidavit with AI...
                            </p>
                            <p className="text-muted small mb-4">
                                This may take up to 90 seconds. Please wait.
                            </p>
                            {/* Show checklist as soon as the worker populates fields (processing_state = 'running') */}
                            {submission?.compliance_fields && renderComplianceFields()}
                        </div>
                    )}

                    {/* ── Result: Compliant ── */}
                    {phase === "result" && submission && (
                        <div>
                            <div className="alert alert-success text-center">
                                <strong>Affidavit Verified</strong>
                                <br />
                                Compliance score: {((submission.classification_confidence ?? 0) * 100).toFixed(0)}%
                            </div>

                            {renderComplianceFields()}

                            {headshotUrl && (
                                <div className="text-center mb-3">
                                    <p className="text-muted small">Extracted profile photo:</p>
                                    <img
                                        src={headshotUrl}
                                        alt="Extracted headshot"
                                        className="rounded-circle"
                                        style={{ width: "120px", height: "120px", objectFit: "cover" }}
                                    />
                                </div>
                            )}

                            <Button variant="primary" className="w-100" onClick={onNext}>
                                Continue to Face Verification
                            </Button>
                        </div>
                    )}

                    {/* ── Result: Non-compliant / Failed ── */}
                    {phase === "failed" && (
                        <div>
                            {submission?.classification_label === "affidavit_unreadable" ? (
                                <div className="alert alert-warning text-center">
                                    <strong>Image Could Not Be Read</strong>
                                    <p className="mb-0 mt-1 small">
                                        The screening model could not read your affidavit clearly.
                                        Please resubmit with a high-quality scan or photograph —
                                        good lighting, no shadows or glare, flat surface, all text fully visible.
                                    </p>
                                </div>
                            ) : (
                                <div className="alert alert-danger text-center">
                                    <strong>Affidavit Not Compliant</strong>
                                    {submission?.classification_label && (
                                        <p className="mb-0 mt-1">{submission.classification_label}</p>
                                    )}
                                </div>
                            )}

                            {submission && renderComplianceFields()}

                            <p className="text-muted text-center">
                                {submission?.classification_label === "affidavit_unreadable"
                                    ? "Tip: Use a flatbed scanner or place the document on a white surface in bright, even light with no glare."
                                    : "Please ensure your affidavit follows the Auto Drafter template and includes all required clauses, signatures, and notary blocks."
                                }
                            </p>

                            <div className="d-flex justify-content-between">
                                <Button variant="secondary" onClick={onPrev}>
                                    Go Back & Re-upload
                                </Button>
                            </div>
                        </div>
                    )}
                </Col>
            </Row>
        </Container>
    );
};

export default AffidavitScreening;
