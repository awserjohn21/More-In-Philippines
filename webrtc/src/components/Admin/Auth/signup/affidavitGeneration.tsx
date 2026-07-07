import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { jsPDF } from "jspdf";
import {
    Box, Typography, Button, Stack, LinearProgress,
    TextField, CircularProgress, Alert, AlertTitle, Divider, Fade, Autocomplete,
} from "@mui/material";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import DownloadIcon from "@mui/icons-material/Download";
import PrintIcon from "@mui/icons-material/Print";
import DescriptionIcon from "@mui/icons-material/Description";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { keyframes } from "@mui/system";

import { SignupProps } from "../../../Props/SignupProps";
import IdVerification from "./idVerification";

// ── Country list ──────────────────────────────────────────────────────────────
// Philippines is pinned first (primary market). All 195 UN-recognised states follow
// alphabetically. FATF-blacklisted countries (🇰🇵 North Korea, 🇮🇷 Iran, 🇲🇲 Myanmar)
// are included — exclusion is a Super Admin responsibility at the review layer.
// Flags are Unicode regional indicator pairs derived from ISO 3166-1 alpha-2 codes.
type CountryOption = { label: string; flag: string };
const COUNTRIES: CountryOption[] = [
    { label: "Philippines", flag: "🇵🇭" },
    { label: "Afghanistan",                      flag: "🇦🇫" },
    { label: "Albania",                          flag: "🇦🇱" },
    { label: "Algeria",                          flag: "🇩🇿" },
    { label: "Andorra",                          flag: "🇦🇩" },
    { label: "Angola",                           flag: "🇦🇴" },
    { label: "Antigua and Barbuda",              flag: "🇦🇬" },
    { label: "Argentina",                        flag: "🇦🇷" },
    { label: "Armenia",                          flag: "🇦🇲" },
    { label: "Australia",                        flag: "🇦🇺" },
    { label: "Austria",                          flag: "🇦🇹" },
    { label: "Azerbaijan",                       flag: "🇦🇿" },
    { label: "Bahamas",                          flag: "🇧🇸" },
    { label: "Bahrain",                          flag: "🇧🇭" },
    { label: "Bangladesh",                       flag: "🇧🇩" },
    { label: "Barbados",                         flag: "🇧🇧" },
    { label: "Belarus",                          flag: "🇧🇾" },
    { label: "Belgium",                          flag: "🇧🇪" },
    { label: "Belize",                           flag: "🇧🇿" },
    { label: "Benin",                            flag: "🇧🇯" },
    { label: "Bhutan",                           flag: "🇧🇹" },
    { label: "Bolivia",                          flag: "🇧🇴" },
    { label: "Bosnia and Herzegovina",           flag: "🇧🇦" },
    { label: "Botswana",                         flag: "🇧🇼" },
    { label: "Brazil",                           flag: "🇧🇷" },
    { label: "Brunei",                           flag: "🇧🇳" },
    { label: "Bulgaria",                         flag: "🇧🇬" },
    { label: "Burkina Faso",                     flag: "🇧🇫" },
    { label: "Burundi",                          flag: "🇧🇮" },
    { label: "Cabo Verde",                       flag: "🇨🇻" },
    { label: "Cambodia",                         flag: "🇰🇭" },
    { label: "Cameroon",                         flag: "🇨🇲" },
    { label: "Canada",                           flag: "🇨🇦" },
    { label: "Central African Republic",         flag: "🇨🇫" },
    { label: "Chad",                             flag: "🇹🇩" },
    { label: "Chile",                            flag: "🇨🇱" },
    { label: "China",                            flag: "🇨🇳" },
    { label: "Colombia",                         flag: "🇨🇴" },
    { label: "Comoros",                          flag: "🇰🇲" },
    { label: "Congo (Democratic Republic)",      flag: "🇨🇩" },
    { label: "Congo (Republic)",                 flag: "🇨🇬" },
    { label: "Costa Rica",                       flag: "🇨🇷" },
    { label: "Côte d'Ivoire",                    flag: "🇨🇮" },
    { label: "Croatia",                          flag: "🇭🇷" },
    { label: "Cuba",                             flag: "🇨🇺" },
    { label: "Cyprus",                           flag: "🇨🇾" },
    { label: "Czechia",                          flag: "🇨🇿" },
    { label: "Denmark",                          flag: "🇩🇰" },
    { label: "Djibouti",                         flag: "🇩🇯" },
    { label: "Dominica",                         flag: "🇩🇲" },
    { label: "Dominican Republic",               flag: "🇩🇴" },
    { label: "Ecuador",                          flag: "🇪🇨" },
    { label: "Egypt",                            flag: "🇪🇬" },
    { label: "El Salvador",                      flag: "🇸🇻" },
    { label: "Equatorial Guinea",                flag: "🇬🇶" },
    { label: "Eritrea",                          flag: "🇪🇷" },
    { label: "Estonia",                          flag: "🇪🇪" },
    { label: "Eswatini",                         flag: "🇸🇿" },
    { label: "Ethiopia",                         flag: "🇪🇹" },
    { label: "Fiji",                             flag: "🇫🇯" },
    { label: "Finland",                          flag: "🇫🇮" },
    { label: "France",                           flag: "🇫🇷" },
    { label: "Gabon",                            flag: "🇬🇦" },
    { label: "Gambia",                           flag: "🇬🇲" },
    { label: "Georgia",                          flag: "🇬🇪" },
    { label: "Germany",                          flag: "🇩🇪" },
    { label: "Ghana",                            flag: "🇬🇭" },
    { label: "Greece",                           flag: "🇬🇷" },
    { label: "Grenada",                          flag: "🇬🇩" },
    { label: "Guatemala",                        flag: "🇬🇹" },
    { label: "Guinea",                           flag: "🇬🇳" },
    { label: "Guinea-Bissau",                    flag: "🇬🇼" },
    { label: "Guyana",                           flag: "🇬🇾" },
    { label: "Haiti",                            flag: "🇭🇹" },
    { label: "Honduras",                         flag: "🇭🇳" },
    { label: "Hungary",                          flag: "🇭🇺" },
    { label: "Iceland",                          flag: "🇮🇸" },
    { label: "India",                            flag: "🇮🇳" },
    { label: "Indonesia",                        flag: "🇮🇩" },
    { label: "Iran",                             flag: "🇮🇷" },
    { label: "Iraq",                             flag: "🇮🇶" },
    { label: "Ireland",                          flag: "🇮🇪" },
    { label: "Israel",                           flag: "🇮🇱" },
    { label: "Italy",                            flag: "🇮🇹" },
    { label: "Jamaica",                          flag: "🇯🇲" },
    { label: "Japan",                            flag: "🇯🇵" },
    { label: "Jordan",                           flag: "🇯🇴" },
    { label: "Kazakhstan",                       flag: "🇰🇿" },
    { label: "Kenya",                            flag: "🇰🇪" },
    { label: "Kiribati",                         flag: "🇰🇮" },
    { label: "Kuwait",                           flag: "🇰🇼" },
    { label: "Kyrgyzstan",                       flag: "🇰🇬" },
    { label: "Laos",                             flag: "🇱🇦" },
    { label: "Latvia",                           flag: "🇱🇻" },
    { label: "Lebanon",                          flag: "🇱🇧" },
    { label: "Lesotho",                          flag: "🇱🇸" },
    { label: "Liberia",                          flag: "🇱🇷" },
    { label: "Libya",                            flag: "🇱🇾" },
    { label: "Liechtenstein",                    flag: "🇱🇮" },
    { label: "Lithuania",                        flag: "🇱🇹" },
    { label: "Luxembourg",                       flag: "🇱🇺" },
    { label: "Madagascar",                       flag: "🇲🇬" },
    { label: "Malawi",                           flag: "🇲🇼" },
    { label: "Malaysia",                         flag: "🇲🇾" },
    { label: "Maldives",                         flag: "🇲🇻" },
    { label: "Mali",                             flag: "🇲🇱" },
    { label: "Malta",                            flag: "🇲🇹" },
    { label: "Marshall Islands",                 flag: "🇲🇭" },
    { label: "Mauritania",                       flag: "🇲🇷" },
    { label: "Mauritius",                        flag: "🇲🇺" },
    { label: "Mexico",                           flag: "🇲🇽" },
    { label: "Micronesia",                       flag: "🇫🇲" },
    { label: "Moldova",                          flag: "🇲🇩" },
    { label: "Monaco",                           flag: "🇲🇨" },
    { label: "Mongolia",                         flag: "🇲🇳" },
    { label: "Montenegro",                       flag: "🇲🇪" },
    { label: "Morocco",                          flag: "🇲🇦" },
    { label: "Mozambique",                       flag: "🇲🇿" },
    { label: "Myanmar",                          flag: "🇲🇲" },
    { label: "Namibia",                          flag: "🇳🇦" },
    { label: "Nauru",                            flag: "🇳🇷" },
    { label: "Nepal",                            flag: "🇳🇵" },
    { label: "Netherlands",                      flag: "🇳🇱" },
    { label: "New Zealand",                      flag: "🇳🇿" },
    { label: "Nicaragua",                        flag: "🇳🇮" },
    { label: "Niger",                            flag: "🇳🇪" },
    { label: "Nigeria",                          flag: "🇳🇬" },
    { label: "North Korea",                      flag: "🇰🇵" },
    { label: "North Macedonia",                  flag: "🇲🇰" },
    { label: "Norway",                           flag: "🇳🇴" },
    { label: "Oman",                             flag: "🇴🇲" },
    { label: "Pakistan",                         flag: "🇵🇰" },
    { label: "Palau",                            flag: "🇵🇼" },
    { label: "Panama",                           flag: "🇵🇦" },
    { label: "Papua New Guinea",                 flag: "🇵🇬" },
    { label: "Paraguay",                         flag: "🇵🇾" },
    { label: "Peru",                             flag: "🇵🇪" },
    { label: "Poland",                           flag: "🇵🇱" },
    { label: "Portugal",                         flag: "🇵🇹" },
    { label: "Qatar",                            flag: "🇶🇦" },
    { label: "Romania",                          flag: "🇷🇴" },
    { label: "Russia",                           flag: "🇷🇺" },
    { label: "Rwanda",                           flag: "🇷🇼" },
    { label: "Saint Kitts and Nevis",            flag: "🇰🇳" },
    { label: "Saint Lucia",                      flag: "🇱🇨" },
    { label: "Saint Vincent and the Grenadines", flag: "🇻🇨" },
    { label: "Samoa",                            flag: "🇼🇸" },
    { label: "San Marino",                       flag: "🇸🇲" },
    { label: "Sao Tome and Principe",            flag: "🇸🇹" },
    { label: "Saudi Arabia",                     flag: "🇸🇦" },
    { label: "Senegal",                          flag: "🇸🇳" },
    { label: "Serbia",                           flag: "🇷🇸" },
    { label: "Seychelles",                       flag: "🇸🇨" },
    { label: "Sierra Leone",                     flag: "🇸🇱" },
    { label: "Singapore",                        flag: "🇸🇬" },
    { label: "Slovakia",                         flag: "🇸🇰" },
    { label: "Slovenia",                         flag: "🇸🇮" },
    { label: "Solomon Islands",                  flag: "🇸🇧" },
    { label: "Somalia",                          flag: "🇸🇴" },
    { label: "South Africa",                     flag: "🇿🇦" },
    { label: "South Korea",                      flag: "🇰🇷" },
    { label: "South Sudan",                      flag: "🇸🇸" },
    { label: "Spain",                            flag: "🇪🇸" },
    { label: "Sri Lanka",                        flag: "🇱🇰" },
    { label: "Sudan",                            flag: "🇸🇩" },
    { label: "Suriname",                         flag: "🇸🇷" },
    { label: "Sweden",                           flag: "🇸🇪" },
    { label: "Switzerland",                      flag: "🇨🇭" },
    { label: "Syria",                            flag: "🇸🇾" },
    { label: "Tajikistan",                       flag: "🇹🇯" },
    { label: "Tanzania",                         flag: "🇹🇿" },
    { label: "Thailand",                         flag: "🇹🇭" },
    { label: "Timor-Leste",                      flag: "🇹🇱" },
    { label: "Togo",                             flag: "🇹🇬" },
    { label: "Tonga",                            flag: "🇹🇴" },
    { label: "Trinidad and Tobago",              flag: "🇹🇹" },
    { label: "Tunisia",                          flag: "🇹🇳" },
    { label: "Türkiye",                          flag: "🇹🇷" },
    { label: "Turkmenistan",                     flag: "🇹🇲" },
    { label: "Tuvalu",                           flag: "🇹🇻" },
    { label: "Uganda",                           flag: "🇺🇬" },
    { label: "Ukraine",                          flag: "🇺🇦" },
    { label: "United Arab Emirates",             flag: "🇦🇪" },
    { label: "United Kingdom",                   flag: "🇬🇧" },
    { label: "United States",                    flag: "🇺🇸" },
    { label: "Uruguay",                          flag: "🇺🇾" },
    { label: "Uzbekistan",                       flag: "🇺🇿" },
    { label: "Vanuatu",                          flag: "🇻🇺" },
    { label: "Venezuela",                        flag: "🇻🇪" },
    { label: "Vietnam",                          flag: "🇻🇳" },
    { label: "Yemen",                            flag: "🇾🇪" },
    { label: "Zambia",                           flag: "🇿🇲" },
    { label: "Zimbabwe",                         flag: "🇿🇼" },
];
import { useAffidavitState, useIdState } from "../../../States/AuthStates";
import { uploadAffidavitFile, createAffidavitSubmission } from "../../../Screening/affidavitApi";
import { extractApiError } from "../../../Utils/apiClient";

type Phase = "form" | "ibp_scan" | "generating" | "preview" | "upload" | "submitting";

const float = keyframes`
  0%, 100% { transform: translateY(0); }
  50%       { transform: translateY(-6px); }
`;

const genStages = [
    { label: "Composing document structure...", progress: 18 },
    { label: "Placing your ID card...",       progress: 52 },
    { label: "Applying notarial layout...",     progress: 79 },
    { label: "Finalizing PDF...",               progress: 94 },
];

const AffidavitGeneration = ({ onNext, onPrev }: SignupProps) => {
    const { formData, setFormData } = useAffidavitState((state) => state);
    const { setFormData: setIdFormData } = useIdState((state) => state);
    const [searchParams] = useSearchParams();

    const [phase, setPhase] = useState<Phase>("form");
    const [ibpAttempted, setIbpAttempted] = useState(false);
    const [pdfBlobUrl, setPdfBlobUrl] = useState<string>("");
    const [uploadFile, setUploadFile] = useState<File | null>(null);
    const [error, setError] = useState("");
    const [genStageIdx, setGenStageIdx] = useState(0);
    const [genProgress, setGenProgress] = useState(0);
    const [genDone, setGenDone] = useState(false);

    useEffect(() => {
        const urlNpub = searchParams.get("npub");
        if (urlNpub && !formData.npub) {
            setFormData("npub", urlNpub);
        }
    }, []);

    useEffect(() => {
        if (phase !== "generating") return;
        setGenStageIdx(0);
        setGenProgress(genStages[0].progress);
        setGenDone(false);

        const timings = [0, 580, 1220, 1860];
        const timers = timings.map((t, i) =>
            setTimeout(() => {
                setGenStageIdx(i);
                setGenProgress(genStages[i].progress);
            }, t)
        );
        const doneTimer = setTimeout(() => {
            setGenProgress(100);
            setGenDone(true);
            setTimeout(() => setPhase("preview"), 420);
        }, 2400);

        return () => {
            timers.forEach(clearTimeout);
            clearTimeout(doneTimer);
        };
    }, [phase]);

    const handleInput = (key: string, e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData(key, e.target.value);
    };

    const fullName = [
        formData.firstName,
        formData.middleInitial ? formData.middleInitial + "." : "",
        formData.lastName,
    ].filter(Boolean).join(" ");

    const handleIdCardUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = reader.result as string;
                setFormData("idCardImage", base64);
                setIdFormData("id", base64);
            };
            reader.readAsDataURL(file);
        }
    };

    // ── Generate PDF ──────────────────────────────────────────────────────

    const generatePdf = () => {
        if (!formData.firstName.trim() || !formData.lastName.trim() || !formData.country.trim() || !formData.address.trim()
            || !formData.idCardImage || !formData.lawyerRegistryWebsite.trim()) {
            setError("Please fill in all fields and upload your Lawyer ID card.");
            return;
        }
        setError("");

        const doc = new jsPDF({ unit: "mm", format: "a4" });
        const pageW = 210;
        const margin = 15;
        const contentW = 180;
        const numX = margin + 5;
        const clauseX = margin + 18;
        const clauseW = contentW - 18;
        const lineH = 5.5;
        let y = margin + 4;

        doc.setFontSize(13);
        doc.setFont("helvetica", "bold");
        doc.text("AFFIDAVIT OF LAWYER", pageW / 2, y, { align: "center" });
        y += 9;

        doc.setFontSize(10);
        const prefix = "I, ";
        const nameStr = `ATTY. ${fullName.toUpperCase()},`;
        const suffixRaw = `of legal age, a citizen of ${formData.country}, with address at ${formData.address}, after having been duly sworn in accordance with law, hereby depose and state:`;

        doc.setFont("helvetica", "normal");
        const prefixW = doc.getTextWidth(prefix);
        doc.setFont("helvetica", "bold");
        const nameW = doc.getTextWidth(nameStr);
        doc.setFont("helvetica", "normal");

        doc.text(prefix, clauseX, y);
        doc.setFont("helvetica", "bold");
        doc.text(nameStr, clauseX + prefixW, y);
        doc.setFont("helvetica", "normal");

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

        doc.text("1.", numX, y);
        const c1Lines = doc.splitTextToSize(
            "I am the person identified above as evidenced by my Integrated Bar of the Philippines ID:",
            clauseW
        );
        doc.text(c1Lines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += c1Lines.length * lineH + 4;

        const imgW = 130;
        const imgH = Math.round(imgW * 0.63);
        const imgX = (pageW - imgW) / 2;
        const imgFormat = formData.idCardImage.startsWith("data:image/png") ? "PNG" : "JPEG";
        try {
            doc.addImage(formData.idCardImage, imgFormat, imgX, y, imgW, imgH);
        } catch {
            doc.text("[ID card image]", pageW / 2, y + imgH / 2, { align: "center" });
        }
        y += imgH + 5;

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

        const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
        const closingLines = doc.splitTextToSize(
            `IN WITNESS WHEREOF, I signed this Affidavit on ${today} at ${formData.address}, Philippines.`,
            clauseW
        );
        doc.text(closingLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += closingLines.length * lineH + 10;

        doc.setFont("helvetica", "bold");
        doc.text(`ATTY. ${fullName.toUpperCase()}`, pageW / 2, y, { align: "center" });
        y += lineH;
        doc.setFont("helvetica", "normal");
        doc.text("Affiant", pageW / 2, y, { align: "center" });
        y += 10;

        const swornLines = doc.splitTextToSize(
            `SUBSCRIBED AND SWORN to before me on ${today} in the Philippines, who is personally known to me or who has the above identification.`,
            clauseW
        );
        doc.text(swornLines, clauseX, y, { align: "justify", maxWidth: clauseW });
        y += swornLines.length * lineH + 5;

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
        setPhase("generating");
    };

    const downloadPdf = () => {
        if (pdfBlobUrl) {
            const a = document.createElement("a");
            a.href = pdfBlobUrl;
            a.download = `Affidavit_of_Lawyer_${fullName.replace(/\s+/g, "_")}.pdf`;
            a.click();
        }
    };

    const printPdf = () => {
        if (pdfBlobUrl) {
            const win = window.open(pdfBlobUrl);
            win?.print();
        }
    };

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

        const npub = formData.npub || searchParams.get("npub") || "";
        setError("");
        setPhase("submitting");

        try {
            let affidavitKey: string;
            try {
                affidavitKey = await uploadAffidavitFile(uploadFile);
            } catch (err) {
                throw new Error(`Affidavit scan upload failed: ${extractApiError(err)}`);
            }

            let idCardKey: string;
            try {
                const idBlob = await fetch(formData.idCardImage).then(r => r.blob());
                const idFile = new File([idBlob], "id_card.jpg", { type: "image/jpeg" });
                idCardKey = await uploadAffidavitFile(idFile, "idCard");
            } catch (err) {
                throw new Error(`ID card upload failed: ${extractApiError(err)}`);
            }

            try {
                const submission = await createAffidavitSubmission({
                    npub: npub || undefined,
                    affidavit_key: affidavitKey,
                    id_card_key: idCardKey,
                    full_name: fullName,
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

    // ── Shared upload zone ────────────────────────────────────────────────

    const UploadZone = ({
        id, hasFile, preview, onUpload, accept,
    }: {
        id: string;
        hasFile: boolean;
        preview: string;
        onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
        accept: string;
    }) => (
        <Box
            component="label"
            htmlFor={id}
            sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 1,
                border: "2px dashed",
                borderColor: hasFile ? "success.main" : "divider",
                borderRadius: 2,
                p: hasFile ? 1.5 : 3,
                cursor: "pointer",
                transition: "border-color 0.2s",
                "&:hover": { borderColor: "primary.main" },
            }}
        >
            {preview ? (
                <>
                    <img src={preview} alt="preview" style={{ maxHeight: 180, borderRadius: 8, display: "block" }} />
                    <Typography variant="caption" color="text.secondary">Click to replace</Typography>
                </>
            ) : (
                <>
                    <UploadFileIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                    <Typography variant="body2" color="text.secondary">Click to upload</Typography>
                    <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
                </>
            )}
            <input id={id} type="file" accept={accept} hidden onChange={onUpload} />
        </Box>
    );

    // ── Render ────────────────────────────────────────────────────────────

    const phaseSubtitle: Record<Phase, string> = {
        form:       "Enter your legal details. These will be embedded in your affidavit document.",
        ibp_scan:   "Scan your IBP QR code to verify your identity against official records.",
        generating: "Please wait while your affidavit is being prepared.",
        preview:    "Your affidavit is generated. Print, sign, notarize, and apostille it — then upload the scan.",
        upload:     "Upload a clear scan of your signed, notarized, and apostilled affidavit.",
        submitting: "Uploading and submitting your affidavit for AI screening...",
    };

    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
            <Box sx={{
                width: "100%",
                maxWidth: 560,
                bgcolor: "white",
                borderRadius: 3,
                border: "1px solid",
                borderColor: "divider",
                p: { xs: 3, sm: 4 },
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Step 2 of 5
                </Typography>
                <LinearProgress variant="determinate" value={20} sx={{ mb: 3, borderRadius: 1 }} />

                <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
                    Affidavit of Lawyer
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    {phaseSubtitle[phase]}
                </Typography>

                {error && <Alert severity="error" sx={{ mb: 2.5 }}>{error}</Alert>}

                {/* ── Phase: IBP QR scan (Philippine lawyers only; runs in addition to,
                    not instead of, the ID-card self-upload below) ── */}
                {phase === "ibp_scan" && (
                    <IdVerification
                        onNext={() => setPhase("form")}
                        onPrev={() => setPhase("form")}
                    />
                )}

                {/* ── Phase: Form ── */}
                {phase === "form" && (
                    <Stack spacing={2.5}>
                        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
                            <TextField
                                label="First Name"
                                value={formData.firstName}
                                onChange={(e) => handleInput("firstName", e)}
                                placeholder="e.g. Juan"
                                size="small"
                                fullWidth
                            />
                            <TextField
                                label="Last Name"
                                value={formData.lastName}
                                onChange={(e) => handleInput("lastName", e)}
                                placeholder="e.g. Dela Cruz"
                                size="small"
                                fullWidth
                            />
                        </Box>

                        <TextField
                            label="Middle Initial"
                            value={formData.middleInitial}
                            onChange={(e) => handleInput("middleInitial", e)}
                            placeholder="e.g. P"
                            size="small"
                            helperText="Optional"
                            slotProps={{ htmlInput: { maxLength: 2 } }}
                            sx={{ maxWidth: 140 }}
                        />

                        <Autocomplete<CountryOption>
                            options={COUNTRIES}
                            value={COUNTRIES.find(c => c.label === formData.country) ?? null}
                            onChange={(_, val) => {
                                const country = val?.label ?? "";
                                setFormData("country", country);
                                if (country === "Philippines" && !ibpAttempted) {
                                    setIbpAttempted(true);
                                    setPhase("ibp_scan");
                                }
                            }}
                            getOptionLabel={(opt) => opt.label}
                            isOptionEqualToValue={(opt, val) => opt.label === val.label}
                            renderOption={(props, opt) => (
                                <li {...props} key={opt.label}>
                                    <span style={{ marginRight: 8, fontSize: "1.2em" }}>{opt.flag}</span>
                                    {opt.label}
                                </li>
                            )}
                            renderInput={(params) => (
                                <TextField
                                    {...params}
                                    label="Country"
                                    size="small"
                                    fullWidth
                                    slotProps={{
                                        ...params.slotProps,
                                        input: {
                                            ...(params.slotProps?.input as object | undefined),
                                            startAdornment: formData.country
                                                ? <span style={{ fontSize: "1.2em", marginRight: 4, lineHeight: 1, flexShrink: 0 }}>
                                                    {COUNTRIES.find(c => c.label === formData.country)?.flag}
                                                  </span>
                                                : null,
                                        },
                                    }}
                                />
                            )}
                            fullWidth
                        />

                        <TextField
                            label="Address"
                            value={formData.address}
                            onChange={(e) => handleInput("address", e)}
                            placeholder="Full address"
                            multiline
                            rows={2}
                            size="small"
                            fullWidth
                        />

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Lawyer ID Card Photo
                            </Typography>
                            <UploadZone
                                id="id-card-upload"
                                hasFile={!!formData.idCardImage}
                                preview={formData.idCardImage}
                                onUpload={handleIdCardUpload}
                                accept="image/*"
                            />
                        </Box>

                        <TextField
                            label="Lawyer Registry Website"
                            value={formData.lawyerRegistryWebsite}
                            onChange={(e) => handleInput("lawyerRegistryWebsite", e)}
                            placeholder="https://www.myibp.ph"
                            size="small"
                            fullWidth
                            type="url"
                        />

                        <Box sx={{ display: "flex", justifyContent: "space-between", pt: 0.5 }}>
                            <Button variant="outlined" onClick={onPrev} sx={{ textTransform: "none" }}>
                                Previous
                            </Button>
                            <Button variant="contained" onClick={generatePdf} sx={{ textTransform: "none", fontWeight: 600 }}>
                                Generate Affidavit PDF
                            </Button>
                        </Box>
                    </Stack>
                )}

                {/* ── Phase: Generating ── */}
                {phase === "generating" && (
                    <Box sx={{ py: 5, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                        <Fade in={!genDone} timeout={300}>
                            <Box sx={{ display: genDone ? "none" : "flex", justifyContent: "center" }}>
                                <DescriptionIcon sx={{
                                    fontSize: 72,
                                    color: "primary.main",
                                    animation: `${float} 1.8s ease-in-out infinite`,
                                }} />
                            </Box>
                        </Fade>
                        <Fade in={genDone} timeout={300}>
                            <Box sx={{ display: genDone ? "flex" : "none", justifyContent: "center" }}>
                                <CheckCircleIcon sx={{ fontSize: 72, color: "success.main" }} />
                            </Box>
                        </Fade>

                        <Box sx={{ width: "100%" }}>
                            <Box sx={{ display: "flex", justifyContent: "space-between", mb: 1 }}>
                                <Typography variant="body2" color="text.secondary">
                                    {genDone ? "Document ready" : genStages[genStageIdx].label}
                                </Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                                    {Math.round(genProgress)}%
                                </Typography>
                            </Box>
                            <LinearProgress
                                variant="determinate"
                                value={genProgress}
                                color={genDone ? "success" : "primary"}
                                sx={{
                                    height: 7,
                                    borderRadius: 4,
                                    "& .MuiLinearProgress-bar": { transition: "transform 0.55s ease" },
                                }}
                            />
                        </Box>
                    </Box>
                )}

                {/* ── Phase: Preview ── */}
                {phase === "preview" && (
                    <Stack spacing={2.5}>
                        <Alert severity="success" icon={<DescriptionIcon />}>
                            <AlertTitle>Affidavit Generated</AlertTitle>
                            Download or print it, complete the steps below, then return to upload your scan.
                        </Alert>

                        <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2.5 }}>
                            <Typography variant="subtitle2" sx={{ mb: 2 }}>Complete these steps:</Typography>
                            <Stack spacing={1.5}>
                                {[
                                    "Print and sign the document",
                                    "Have it notarized",
                                    "Have it apostilled",
                                    "Scan and upload the completed document",
                                ].map((step, i) => (
                                    <Box key={step} sx={{ display: "flex", gap: 1.5, alignItems: "center" }}>
                                        <Box sx={{
                                            width: 26, height: 26, borderRadius: "50%",
                                            bgcolor: "primary.main", color: "white",
                                            display: "flex", alignItems: "center", justifyContent: "center",
                                            flexShrink: 0, fontSize: "0.75rem", fontWeight: 700,
                                        }}>
                                            {i + 1}
                                        </Box>
                                        <Typography variant="body2">{step}</Typography>
                                    </Box>
                                ))}
                            </Stack>
                        </Box>

                        <Stack direction="row" spacing={1.5}>
                            <Button fullWidth variant="outlined" startIcon={<DownloadIcon />} onClick={downloadPdf} sx={{ textTransform: "none" }}>
                                Download PDF
                            </Button>
                            <Button fullWidth variant="outlined" startIcon={<PrintIcon />} onClick={printPdf} sx={{ textTransform: "none" }}>
                                Print
                            </Button>
                        </Stack>

                        <Divider />

                        <Button fullWidth variant="contained" size="large" onClick={() => setPhase("upload")} sx={{ textTransform: "none", fontWeight: 600 }}>
                            I have my signed, notarized document
                        </Button>

                        <Button fullWidth variant="text" onClick={() => setPhase("form")} sx={{ textTransform: "none", color: "text.secondary" }}>
                            Go back and edit
                        </Button>
                    </Stack>
                )}

                {/* ── Phase: Upload ── */}
                {phase === "upload" && (
                    <Stack spacing={2.5} component="form" onSubmit={handleSubmit}>
                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Affidavit Scan
                            </Typography>
                            <UploadZone
                                id="affidavit-upload"
                                hasFile={!!uploadFile}
                                preview={formData.uploadedAffidavit}
                                onUpload={handleAffidavitUpload}
                                accept="image/jpeg,image/png"
                            />
                        </Box>

                        <Box sx={{ display: "flex", justifyContent: "space-between", pt: 0.5 }}>
                            <Button variant="outlined" onClick={() => setPhase("preview")} sx={{ textTransform: "none" }}>
                                Back
                            </Button>
                            <Button type="submit" variant="contained" disabled={!uploadFile} sx={{ textTransform: "none", fontWeight: 600 }}>
                                Submit for Screening
                            </Button>
                        </Box>
                    </Stack>
                )}

                {/* ── Phase: Submitting ── */}
                {phase === "submitting" && (
                    <Box sx={{ py: 6, display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                        <CircularProgress size={48} />
                        <Typography variant="body1">Uploading your affidavit...</Typography>
                        <Typography variant="body2" color="text.secondary">This may take a moment.</Typography>
                    </Box>
                )}
            </Box>
        </Box>
    );
};

export default AffidavitGeneration;
