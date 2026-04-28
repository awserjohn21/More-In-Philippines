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
        const pageW = 210;
        const margin = 15;          // left/right page margin
        const contentW = 180;       // pageW - 2*margin
        const numX = margin + 5;    // "1." "2." etc left position
        const clauseX = margin + 18;// clause body text left edge (hanging indent)
        const clauseW = contentW - 18;
        const lineH = 5.5;
        let y = margin + 4;

        // ── Title ──────────────────────────────────────────────────────────
        doc.setFontSize(13);
        doc.setFont("helvetica", "bold");
        doc.text("AFFIDAVIT OF LAWYER", pageW / 2, y, { align: "center" });
        y += 9;

        // ── Opening paragraph — bold name inline ───────────────────────────
        doc.setFontSize(10);
        const prefix = "I, ";
        const nameStr = `ATTY. ${formData.fullName.toUpperCase()},`;
        const suffixRaw = `of legal age, a citizen of ${formData.country}, with address at ${formData.address}, after having been duly sworn in accordance with law, hereby depose and state:`;

        doc.setFont("helvetica", "normal");
        const prefixW = doc.getTextWidth(prefix);
        doc.setFont("helvetica", "bold");
        const nameW = doc.getTextWidth(nameStr);
        doc.setFont("helvetica", "normal");

        // Line 1: "I, " (normal) + bold name — indented to clauseX to align with clause bodies
        doc.text(prefix, clauseX, y);
        doc.setFont("helvetica", "bold");
        doc.text(nameStr, clauseX + prefixW, y);
        doc.setFont("helvetica", "normal");

        // Fill the rest of line 1 with as many suffix words as fit, wrap rest below
        const line1AvailW = clauseW - prefixW - nameW;
        const suffixWords = suffixRaw.split(" ");
        let line1Text = "";
        let splitAt = 0;
        for (let i = 0; i < suffixWords.length; i++) {
            const candidate = line1Text ? line1Text + " " + suffixWords[i] : suffixWords[i];
            if (doc.getTextWidth(" " + candidate) <= line1AvailW) {
                line1Text = candidate;
                splitAt = i + 1;
            } else break;
        }
        if (line1Text) doc.text(" " + line1Text, clauseX + prefixW + nameW, y);
        y += lineH;
        if (splitAt < suffixWords.length) {
            const rest = suffixWords.slice(splitAt).join(" ");
            const restLines = doc.splitTextToSize(rest, clauseW);
            doc.text(restLines, clauseX, y, { align: "justify", maxWidth: clauseW });
            y += restLines.length * lineH;
        }
        y += 4;

        // ── Clause 1 — hanging indent ──────────────────────────────────────
        doc.text("1.", numX, y);
        const c1Lines = doc.splitTextToSize(
            "I am the person identified above as evidenced by my Integrated Bar of the Philippines ID:",
            clauseW
        );
        doc.text(c1Lines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += c1Lines.length * lineH + 4;

        // ID card image — large and centered (~72% of content width)
        const imgW = 130;
        const imgH = Math.round(imgW * 0.63); // ~82mm, standard card aspect ratio
        const imgX = (pageW - imgW) / 2;
        const imgFormat = formData.idCardImage.startsWith("data:image/png") ? "PNG" : "JPEG";
        try {
            doc.addImage(formData.idCardImage, imgFormat, imgX, y, imgW, imgH);
        } catch {
            doc.text("[ID card image]", pageW / 2, y + imgH / 2, { align: "center" });
        }
        y += imgH + 5;

        // ── Clauses 2, 3, 4 — hanging indent ──────────────────────────────
        const clauseBodies = [
            "I am a duly and currently admitted, active, in-good-standing, and licensed lawyer/attorney-at-law, authorized to practice law in my country. This can be publicly verified through the registry in IBP.",
            "I execute this Affidavit for the sole purpose that any concerned person or entity may verify my status as a licensed lawyer, and specifically for purposes of representation in relation to the matter described below, including for cross-border or international use.",
            "I declare under oath (or affirmation) that the statements/attachments in this Affidavit are true and correct/genuine to the best of my knowledge and belief.",
        ];
        clauseBodies.forEach((body, i) => {
            doc.text(`${i + 2}.`, numX, y);
            const lines = doc.splitTextToSize(body, clauseW);
            doc.text(lines, clauseX, y, { align: "justify", maxWidth: clauseW });
            y += lines.length * lineH + 3;
        });

        // ── Closing ────────────────────────────────────────────────────────
        const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
        const closingLines = doc.splitTextToSize(
            `IN WITNESS WHEREOF, I signed this Affidavit on ${today} at ${formData.address}, Philippines.`,
            clauseW
        );
        doc.text(closingLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += closingLines.length * lineH + 10;

        // ── Signature block — centered ──────────────────────────────────────
        doc.setFont("helvetica", "bold");
        doc.text(`ATTY. ${formData.fullName.toUpperCase()}`, pageW / 2, y, { align: "center" });
        y += lineH;
        doc.setFont("helvetica", "normal");
        doc.text("Affiant", pageW / 2, y, { align: "center" });
        y += 10;

        // ── Subscribed and sworn ───────────────────────────────────────────
        const swornLines = doc.splitTextToSize(
            `SUBSCRIBED AND SWORN to before me on ${today} in the Philippines, who is personally known to me or who has the above identification.`,
            clauseW
        );
        doc.text(swornLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += swornLines.length * lineH + 5;

        // ── Bottom section — Doc/Page/Book/Series LEFT, NOTARY PUBLIC RIGHT ─
        const bottomY = y;
        const currentYear = new Date().getFullYear();
        ["Doc. No. _____.", "Page No. _____.", "Book No. _____.", `Series of ${currentYear}.`].forEach((line, i) => {
            doc.text(line, margin, bottomY + i * lineH);
        });
        doc.setFont("helvetica", "bold");
        doc.text("NOTARY PUBLIC", margin + contentW, bottomY, { align: "right" });
        doc.setFont("helvetica", "normal");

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
