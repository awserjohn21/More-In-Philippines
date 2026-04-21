import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Container, Row, Col, Form, Button, Spinner } from "react-bootstrap";
import { jsPDF } from "jspdf";

import { SignupProps } from "../../../Props/SignupProps";
import { useAffidavitState, useIdState } from "../../../States/AuthStates";
import { uploadAffidavitFile, createAffidavitSubmission } from "../../../Screening/affidavitApi";
import { extractApiError } from "../../../Utils/apiClient";

type Phase = "form" | "preview" | "upload" | "submitting";

const AffidavitGeneration = ({ onNext, onPrev }: SignupProps) => {
    const { formData, setFormData } = useAffidavitState((state) => state);
    const { setFormData: setIdFormData } = useIdState((state) => state);
    const [searchParams] = useSearchParams();

    const [phase, setPhase] = useState<Phase>("form");
    const [pdfBlobUrl, setPdfBlobUrl] = useState<string>("");
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [error, setError] = useState("");

    // Sync npub from URL into form state on mount (survives Zustand resets)
    useEffect(() => {
        const urlNpub = searchParams.get("npub");
        if (urlNpub && !formData.npub) {
            setFormData("npub", urlNpub);
        }
    }, []);

    const handleInput = (key: string, e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData(key, e.target.value);
    };

    const handleIdCardUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = reader.result as string;
                setFormData("idCardImage", base64);
                // Also store in useIdState so faceVerification can use it later
                setIdFormData("id", base64);
            };
            reader.readAsDataURL(file);
        }
    };

    // ── Generate PDF ──────────────────────────────────────────────────────

    const generatePdf = () => {
        if (!formData.fullName.trim() || !formData.country.trim() || !formData.address.trim()
            || !formData.idCardImage || !formData.lawyerRegistryWebsite.trim()) {
            setError("Please fill in all fields and upload your Lawyer ID card.");
            return;
        }
        setError("");

        const doc = new jsPDF({ unit: "mm", format: "a4" });
        const margin = 20;
        const pageWidth = 210;
        const contentWidth = pageWidth - margin * 2;
        let y = margin;

        // Title
        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.text("AFFIDAVIT OF LAWYER", pageWidth / 2, y, { align: "center" });
        y += 12;

        doc.setFontSize(11);
        doc.setFont("helvetica", "normal");

        // Opening declaration
        const opening = `I, ${formData.fullName.toUpperCase()}, of legal age, a citizen of ${formData.country}, with address at ${formData.address}, after being duly sworn according to law, hereby declare:`;
        const openingLines = doc.splitTextToSize(opening, contentWidth);
        doc.text(openingLines, margin, y);
        y += openingLines.length * 5 + 8;

        // Clause 1 — Identity with embedded ID card image
        doc.setFont("helvetica", "bold");
        doc.text("Clause 1: Identity Statement", margin, y);
        y += 6;
        doc.setFont("helvetica", "normal");
        const clause1Text = `That I am the person identified in the Lawyer ID card shown below, issued by the relevant national bar or law society:`;
        const c1Lines = doc.splitTextToSize(clause1Text, contentWidth);
        doc.text(c1Lines, margin, y);
        y += c1Lines.length * 5 + 4;

        // Embed ID card image
        try {
            doc.addImage(formData.idCardImage, "JPEG", margin, y, 60, 40);
            y += 44;
        } catch {
            // If image embedding fails, add placeholder text
            doc.text("[Lawyer ID Card Image]", margin, y);
            y += 8;
        }

        // Clause 2 — Active standing
        doc.setFont("helvetica", "bold");
        doc.text("Clause 2: Active Standing Declaration", margin, y);
        y += 6;
        doc.setFont("helvetica", "normal");
        const clause2Text = `That I am a lawyer in active standing, as verifiable through the official registry at: ${formData.lawyerRegistryWebsite}`;
        const c2Lines = doc.splitTextToSize(clause2Text, contentWidth);
        doc.text(c2Lines, margin, y);
        y += c2Lines.length * 5 + 8;

        // Clause 3 — Purpose
        doc.setFont("helvetica", "bold");
        doc.text("Clause 3: Purpose", margin, y);
        y += 6;
        doc.setFont("helvetica", "normal");
        const clause3Text = `That this affidavit is being executed for cross-border and international use in connection with legal proceedings and services provided through the Auto Drafter platform.`;
        const c3Lines = doc.splitTextToSize(clause3Text, contentWidth);
        doc.text(c3Lines, margin, y);
        y += c3Lines.length * 5 + 8;

        // Clause 4 — Oath
        doc.setFont("helvetica", "bold");
        doc.text("Clause 4: Oath of Truth", margin, y);
        y += 6;
        doc.setFont("helvetica", "normal");
        const clause4Text = `That I solemnly declare under oath that the foregoing statements are true and correct to the best of my knowledge and belief.`;
        const c4Lines = doc.splitTextToSize(clause4Text, contentWidth);
        doc.text(c4Lines, margin, y);
        y += c4Lines.length * 5 + 12;

        // Closing
        const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
        const closing = `IN WITNESS WHEREOF, I sign this Affidavit on ${today} at ${formData.address}, ${formData.country}.`;
        const closingLines = doc.splitTextToSize(closing, contentWidth);
        doc.text(closingLines, margin, y);
        y += closingLines.length * 5 + 20;

        // Signature block
        doc.text("_______________________________", margin, y);
        y += 6;
        doc.setFont("helvetica", "bold");
        doc.text(`${formData.fullName.toUpperCase()}`, margin, y);
        y += 5;
        doc.setFont("helvetica", "normal");
        doc.text("Affiant", margin, y);
        y += 20;

        // Notary block
        doc.setFont("helvetica", "bold");
        doc.text("SUBSCRIBED AND SWORN", margin, y);
        y += 6;
        doc.setFont("helvetica", "normal");
        doc.text(`Before me, this ______ day of ____________, 20____, at __________________.`, margin, y);
        y += 12;
        doc.text("_______________________________", margin, y);
        y += 6;
        doc.text("NOTARY PUBLIC", margin, y);

        const blob = doc.output("blob");
        setFormData("generatedPdfBlob", blob);
        const url = URL.createObjectURL(blob);
        setPdfBlobUrl(url);
        setPhase("preview");
    };

    const downloadPdf = () => {
        if (pdfBlobUrl) {
            const a = document.createElement("a");
            a.href = pdfBlobUrl;
            a.download = `Affidavit_of_Lawyer_${formData.fullName.replace(/\s+/g, "_")}.pdf`;
            a.click();
        }
    };

    const printPdf = () => {
        if (pdfBlobUrl) {
            const win = window.open(pdfBlobUrl);
            win?.print();
        }
    };

    // ── Upload signed/notarized scan ──────────────────────────────────────

    const handleAffidavitUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            setUploadFile(file);
            const reader = new FileReader();
            reader.onload = () => {
                setFormData("uploadedAffidavit", reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!uploadFile) {
            setError("Please upload your signed, notarized, and apostilled affidavit scan.");
            return;
        }

        // In login-based verification, npub may be present. In fresh signup, it will be absent.
        const npub = formData.npub || searchParams.get("npub") || "";

        setError("");
        setPhase("submitting");

        try {
            // Upload both files to S3
            let affidavitKey: string;
            try {
                affidavitKey = await uploadAffidavitFile(uploadFile);
            } catch (err) {
                throw new Error(`Affidavit scan upload failed: ${extractApiError(err)}`);
            }

            // Convert ID card base64 to File for upload
            let idCardKey: string;
            try {
                const idBlob = await fetch(formData.idCardImage).then(r => r.blob());
                const idFile = new File([idBlob], "id_card.jpg", { type: "image/jpeg" });
                idCardKey = await uploadAffidavitFile(idFile);
            } catch (err) {
                throw new Error(`ID card upload failed: ${extractApiError(err)}`);
            }

            // Create screening submission
            try {
                const submission = await createAffidavitSubmission({
                    npub: npub || undefined,
                    affidavit_key: affidavitKey,
                    id_card_key: idCardKey,
                    full_name: formData.fullName,
                    country: formData.country,
                    address: formData.address,
                    lawyer_registry_website: formData.lawyerRegistryWebsite,
                });
                setFormData("submissionId", submission.id);
            } catch (err) {
                throw new Error(`Screening submission failed: ${extractApiError(err)}`);
            }

            onNext();
        } catch (err: unknown) {
            console.error("Affidavit submission failed:", err);
            const msg = err instanceof Error ? err.message : extractApiError(err);
            setError(msg);
            setPhase("upload");
        }
    };

    // ── Render ────────────────────────────────────────────────────────────

    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row className="w-100 justify-content-center">
                <Col xs={12} md={10} lg={8} xl={6} className="border border-dark rounded p-4">
                    <h3 className="text-center mb-3">Affidavit of Lawyer</h3>

                    {error && <div className="alert alert-danger">{error}</div>}

                    {/* ── Phase 1: Form ── */}
                    {phase === "form" && (
                        <Form>
                            <Form.Group className="mb-2">
                                <Form.Label>Full Name</Form.Label>
                                <Form.Control
                                    type="text"
                                    value={formData.fullName}
                                    onChange={(e) => handleInput("fullName", e)}
                                    placeholder="e.g. Juan Dela Cruz"
                                />
                            </Form.Group>

                            <Form.Group className="mb-2">
                                <Form.Label>Country</Form.Label>
                                <Form.Control
                                    type="text"
                                    value={formData.country}
                                    onChange={(e) => handleInput("country", e)}
                                    placeholder="e.g. Philippines"
                                />
                            </Form.Group>

                            <Form.Group className="mb-2">
                                <Form.Label>Address</Form.Label>
                                <Form.Control
                                    as="textarea"
                                    rows={2}
                                    value={formData.address}
                                    onChange={(e) => handleInput("address", e)}
                                    placeholder="Full address"
                                />
                            </Form.Group>

                            <Form.Group className="mb-2">
                                <Form.Label>Lawyer ID Card Photo</Form.Label>
                                <Form.Control
                                    type="file"
                                    accept="image/*"
                                    onChange={handleIdCardUpload}
                                />
                                {formData.idCardImage && (
                                    <img
                                        src={formData.idCardImage}
                                        alt="ID Card preview"
                                        className="img-fluid mt-2"
                                        style={{ maxHeight: "150px" }}
                                    />
                                )}
                            </Form.Group>

                            <Form.Group className="mb-3">
                                <Form.Label>Lawyer Registry Website</Form.Label>
                                <Form.Control
                                    type="url"
                                    value={formData.lawyerRegistryWebsite}
                                    onChange={(e) => handleInput("lawyerRegistryWebsite", e)}
                                    placeholder="e.g. https://www.myibp.ph"
                                />
                            </Form.Group>

                            <div className="d-flex justify-content-between">
                                <Button variant="secondary" onClick={onPrev}>Previous</Button>
                                <Button variant="primary" onClick={generatePdf}>Generate Affidavit PDF</Button>
                            </div>
                        </Form>
                    )}

                    {/* ── Phase 2: PDF Preview ── */}
                    {phase === "preview" && (
                        <div>
                            <p className="text-muted text-center">
                                Your affidavit has been generated. Download or print it, then:
                            </p>
                            <ol>
                                <li>Print and sign the document</li>
                                <li>Have it notarized</li>
                                <li>Have it apostilled</li>
                                <li>Scan the completed document and upload below</li>
                            </ol>

                            <div className="d-flex gap-2 mb-3 justify-content-center">
                                <Button variant="outline-primary" onClick={downloadPdf}>
                                    Download PDF
                                </Button>
                                <Button variant="outline-primary" onClick={printPdf}>
                                    Print PDF
                                </Button>
                            </div>

                            <hr />

                            <Button
                                variant="primary"
                                className="w-100"
                                onClick={() => setPhase("upload")}
                            >
                                I have my signed, notarized, apostilled document ready
                            </Button>

                            <Button
                                variant="link"
                                className="w-100 mt-2"
                                onClick={() => setPhase("form")}
                            >
                                Go back and edit
                            </Button>
                        </div>
                    )}

                    {/* ── Phase 3: Upload signed scan ── */}
                    {phase === "upload" && (
                        <Form onSubmit={handleSubmit}>
                            <p className="text-muted text-center">
                                Upload a scan of your signed, notarized, and apostilled affidavit.
                            </p>
                            <Form.Group className="mb-3">
                                <Form.Label>Affidavit Scan (JPEG/PNG)</Form.Label>
                                <Form.Control
                                    type="file"
                                    accept="image/jpeg,image/png"
                                    onChange={handleAffidavitUpload}
                                />
                            </Form.Group>

                            {formData.uploadedAffidavit && (
                                <img
                                    src={formData.uploadedAffidavit}
                                    alt="Affidavit scan preview"
                                    className="img-fluid mb-3"
                                    style={{ maxHeight: "300px" }}
                                />
                            )}

                            <div className="d-flex justify-content-between">
                                <Button variant="secondary" onClick={() => setPhase("preview")}>
                                    Back
                                </Button>
                                <Button type="submit" variant="primary" disabled={!uploadFile}>
                                    Submit for Screening
                                </Button>
                            </div>
                        </Form>
                    )}

                    {/* ── Phase 4: Submitting ── */}
                    {phase === "submitting" && (
                        <div className="text-center py-5">
                            <Spinner animation="border" />
                            <p className="mt-3">Uploading and submitting your affidavit...</p>
                        </div>
                    )}
                </Col>
            </Row>
        </Container>
    );
};

export default AffidavitGeneration;
