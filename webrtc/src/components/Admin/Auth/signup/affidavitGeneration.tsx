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
type CountryOption = { label: string; code: string; flag: string };
const COUNTRIES: CountryOption[] = [
    { label: "Philippines", code: "PH", flag: "🇵🇭" },
    { label: "Afghanistan",                      code: "AF", flag: "🇦🇫" },
    { label: "Albania",                          code: "AL", flag: "🇦🇱" },
    { label: "Algeria",                          code: "DZ", flag: "🇩🇿" },
    { label: "Andorra",                          code: "AD", flag: "🇦🇩" },
    { label: "Angola",                           code: "AO", flag: "🇦🇴" },
    { label: "Antigua and Barbuda",              code: "AG", flag: "🇦🇬" },
    { label: "Argentina",                        code: "AR", flag: "🇦🇷" },
    { label: "Armenia",                          code: "AM", flag: "🇦🇲" },
    { label: "Australia",                        code: "AU", flag: "🇦🇺" },
    { label: "Austria",                          code: "AT", flag: "🇦🇹" },
    { label: "Azerbaijan",                       code: "AZ", flag: "🇦🇿" },
    { label: "Bahamas",                          code: "BS", flag: "🇧🇸" },
    { label: "Bahrain",                          code: "BH", flag: "🇧🇭" },
    { label: "Bangladesh",                       code: "BD", flag: "🇧🇩" },
    { label: "Barbados",                         code: "BB", flag: "🇧🇧" },
    { label: "Belarus",                          code: "BY", flag: "🇧🇾" },
    { label: "Belgium",                          code: "BE", flag: "🇧🇪" },
    { label: "Belize",                           code: "BZ", flag: "🇧🇿" },
    { label: "Benin",                            code: "BJ", flag: "🇧🇯" },
    { label: "Bhutan",                           code: "BT", flag: "🇧🇹" },
    { label: "Bolivia",                          code: "BO", flag: "🇧🇴" },
    { label: "Bosnia and Herzegovina",           code: "BA", flag: "🇧🇦" },
    { label: "Botswana",                         code: "BW", flag: "🇧🇼" },
    { label: "Brazil",                           code: "BR", flag: "🇧🇷" },
    { label: "Brunei",                           code: "BN", flag: "🇧🇳" },
    { label: "Bulgaria",                         code: "BG", flag: "🇧🇬" },
    { label: "Burkina Faso",                     code: "BF", flag: "🇧🇫" },
    { label: "Burundi",                          code: "BI", flag: "🇧🇮" },
    { label: "Cabo Verde",                       code: "CV", flag: "🇨🇻" },
    { label: "Cambodia",                         code: "KH", flag: "🇰🇭" },
    { label: "Cameroon",                         code: "CM", flag: "🇨🇲" },
    { label: "Canada",                           code: "CA", flag: "🇨🇦" },
    { label: "Central African Republic",         code: "CF", flag: "🇨🇫" },
    { label: "Chad",                             code: "TD", flag: "🇹🇩" },
    { label: "Chile",                            code: "CL", flag: "🇨🇱" },
    { label: "China",                            code: "CN", flag: "🇨🇳" },
    { label: "Colombia",                         code: "CO", flag: "🇨🇴" },
    { label: "Comoros",                          code: "KM", flag: "🇰🇲" },
    { label: "Congo (Democratic Republic)",      code: "CD", flag: "🇨🇩" },
    { label: "Congo (Republic)",                 code: "CG", flag: "🇨🇬" },
    { label: "Costa Rica",                       code: "CR", flag: "🇨🇷" },
    { label: "Côte d'Ivoire",                    code: "CI", flag: "🇨🇮" },
    { label: "Croatia",                          code: "HR", flag: "🇭🇷" },
    { label: "Cuba",                             code: "CU", flag: "🇨🇺" },
    { label: "Cyprus",                           code: "CY", flag: "🇨🇾" },
    { label: "Czechia",                          code: "CZ", flag: "🇨🇿" },
    { label: "Denmark",                          code: "DK", flag: "🇩🇰" },
    { label: "Djibouti",                         code: "DJ", flag: "🇩🇯" },
    { label: "Dominica",                         code: "DM", flag: "🇩🇲" },
    { label: "Dominican Republic",               code: "DO", flag: "🇩🇴" },
    { label: "Ecuador",                          code: "EC", flag: "🇪🇨" },
    { label: "Egypt",                            code: "EG", flag: "🇪🇬" },
    { label: "El Salvador",                      code: "SV", flag: "🇸🇻" },
    { label: "Equatorial Guinea",                code: "GQ", flag: "🇬🇶" },
    { label: "Eritrea",                          code: "ER", flag: "🇪🇷" },
    { label: "Estonia",                          code: "EE", flag: "🇪🇪" },
    { label: "Eswatini",                         code: "SZ", flag: "🇸🇿" },
    { label: "Ethiopia",                         code: "ET", flag: "🇪🇹" },
    { label: "Fiji",                             code: "FJ", flag: "🇫🇯" },
    { label: "Finland",                          code: "FI", flag: "🇫🇮" },
    { label: "France",                           code: "FR", flag: "🇫🇷" },
    { label: "Gabon",                            code: "GA", flag: "🇬🇦" },
    { label: "Gambia",                           code: "GM", flag: "🇬🇲" },
    { label: "Georgia",                          code: "GE", flag: "🇬🇪" },
    { label: "Germany",                          code: "DE", flag: "🇩🇪" },
    { label: "Ghana",                            code: "GH", flag: "🇬🇭" },
    { label: "Greece",                           code: "GR", flag: "🇬🇷" },
    { label: "Grenada",                          code: "GD", flag: "🇬🇩" },
    { label: "Guatemala",                        code: "GT", flag: "🇬🇹" },
    { label: "Guinea",                           code: "GN", flag: "🇬🇳" },
    { label: "Guinea-Bissau",                    code: "GW", flag: "🇬🇼" },
    { label: "Guyana",                           code: "GY", flag: "🇬🇾" },
    { label: "Haiti",                            code: "HT", flag: "🇭🇹" },
    { label: "Honduras",                         code: "HN", flag: "🇭🇳" },
    { label: "Hungary",                          code: "HU", flag: "🇭🇺" },
    { label: "Iceland",                          code: "IS", flag: "🇮🇸" },
    { label: "India",                            code: "IN", flag: "🇮🇳" },
    { label: "Indonesia",                        code: "ID", flag: "🇮🇩" },
    { label: "Iran",                             code: "IR", flag: "🇮🇷" },
    { label: "Iraq",                             code: "IQ", flag: "🇮🇶" },
    { label: "Ireland",                          code: "IE", flag: "🇮🇪" },
    { label: "Israel",                           code: "IL", flag: "🇮🇱" },
    { label: "Italy",                            code: "IT", flag: "🇮🇹" },
    { label: "Jamaica",                          code: "JM", flag: "🇯🇲" },
    { label: "Japan",                            code: "JP", flag: "🇯🇵" },
    { label: "Jordan",                           code: "JO", flag: "🇯🇴" },
    { label: "Kazakhstan",                       code: "KZ", flag: "🇰🇿" },
    { label: "Kenya",                            code: "KE", flag: "🇰🇪" },
    { label: "Kiribati",                         code: "KI", flag: "🇰🇮" },
    { label: "Kuwait",                           code: "KW", flag: "🇰🇼" },
    { label: "Kyrgyzstan",                       code: "KG", flag: "🇰🇬" },
    { label: "Laos",                             code: "LA", flag: "🇱🇦" },
    { label: "Latvia",                           code: "LV", flag: "🇱🇻" },
    { label: "Lebanon",                          code: "LB", flag: "🇱🇧" },
    { label: "Lesotho",                          code: "LS", flag: "🇱🇸" },
    { label: "Liberia",                          code: "LR", flag: "🇱🇷" },
    { label: "Libya",                            code: "LY", flag: "🇱🇾" },
    { label: "Liechtenstein",                    code: "LI", flag: "🇱🇮" },
    { label: "Lithuania",                        code: "LT", flag: "🇱🇹" },
    { label: "Luxembourg",                       code: "LU", flag: "🇱🇺" },
    { label: "Madagascar",                       code: "MG", flag: "🇲🇬" },
    { label: "Malawi",                           code: "MW", flag: "🇲🇼" },
    { label: "Malaysia",                         code: "MY", flag: "🇲🇾" },
    { label: "Maldives",                         code: "MV", flag: "🇲🇻" },
    { label: "Mali",                             code: "ML", flag: "🇲🇱" },
    { label: "Malta",                            code: "MT", flag: "🇲🇹" },
    { label: "Marshall Islands",                 code: "MH", flag: "🇲🇭" },
    { label: "Mauritania",                       code: "MR", flag: "🇲🇷" },
    { label: "Mauritius",                        code: "MU", flag: "🇲🇺" },
    { label: "Mexico",                           code: "MX", flag: "🇲🇽" },
    { label: "Micronesia",                       code: "FM", flag: "🇫🇲" },
    { label: "Moldova",                          code: "MD", flag: "🇲🇩" },
    { label: "Monaco",                           code: "MC", flag: "🇲🇨" },
    { label: "Mongolia",                         code: "MN", flag: "🇲🇳" },
    { label: "Montenegro",                       code: "ME", flag: "🇲🇪" },
    { label: "Morocco",                          code: "MA", flag: "🇲🇦" },
    { label: "Mozambique",                       code: "MZ", flag: "🇲🇿" },
    { label: "Myanmar",                          code: "MM", flag: "🇲🇲" },
    { label: "Namibia",                          code: "NA", flag: "🇳🇦" },
    { label: "Nauru",                            code: "NR", flag: "🇳🇷" },
    { label: "Nepal",                            code: "NP", flag: "🇳🇵" },
    { label: "Netherlands",                      code: "NL", flag: "🇳🇱" },
    { label: "New Zealand",                      code: "NZ", flag: "🇳🇿" },
    { label: "Nicaragua",                        code: "NI", flag: "🇳🇮" },
    { label: "Niger",                            code: "NE", flag: "🇳🇪" },
    { label: "Nigeria",                          code: "NG", flag: "🇳🇬" },
    { label: "North Korea",                      code: "KP", flag: "🇰🇵" },
    { label: "North Macedonia",                  code: "MK", flag: "🇲🇰" },
    { label: "Norway",                           code: "NO", flag: "🇳🇴" },
    { label: "Oman",                             code: "OM", flag: "🇴🇲" },
    { label: "Pakistan",                         code: "PK", flag: "🇵🇰" },
    { label: "Palau",                            code: "PW", flag: "🇵🇼" },
    { label: "Panama",                           code: "PA", flag: "🇵🇦" },
    { label: "Papua New Guinea",                 code: "PG", flag: "🇵🇬" },
    { label: "Paraguay",                         code: "PY", flag: "🇵🇾" },
    { label: "Peru",                             code: "PE", flag: "🇵🇪" },
    { label: "Poland",                           code: "PL", flag: "🇵🇱" },
    { label: "Portugal",                         code: "PT", flag: "🇵🇹" },
    { label: "Qatar",                            code: "QA", flag: "🇶🇦" },
    { label: "Romania",                          code: "RO", flag: "🇷🇴" },
    { label: "Russia",                           code: "RU", flag: "🇷🇺" },
    { label: "Rwanda",                           code: "RW", flag: "🇷🇼" },
    { label: "Saint Kitts and Nevis",            code: "KN", flag: "🇰🇳" },
    { label: "Saint Lucia",                      code: "LC", flag: "🇱🇨" },
    { label: "Saint Vincent and the Grenadines", code: "VC", flag: "🇻🇨" },
    { label: "Samoa",                            code: "WS", flag: "🇼🇸" },
    { label: "San Marino",                       code: "SM", flag: "🇸🇲" },
    { label: "Sao Tome and Principe",            code: "ST", flag: "🇸🇹" },
    { label: "Saudi Arabia",                     code: "SA", flag: "🇸🇦" },
    { label: "Senegal",                          code: "SN", flag: "🇸🇳" },
    { label: "Serbia",                           code: "RS", flag: "🇷🇸" },
    { label: "Seychelles",                       code: "SC", flag: "🇸🇨" },
    { label: "Sierra Leone",                     code: "SL", flag: "🇸🇱" },
    { label: "Singapore",                        code: "SG", flag: "🇸🇬" },
    { label: "Slovakia",                         code: "SK", flag: "🇸🇰" },
    { label: "Slovenia",                         code: "SI", flag: "🇸🇮" },
    { label: "Solomon Islands",                  code: "SB", flag: "🇸🇧" },
    { label: "Somalia",                          code: "SO", flag: "🇸🇴" },
    { label: "South Africa",                     code: "ZA", flag: "🇿🇦" },
    { label: "South Korea",                      code: "KR", flag: "🇰🇷" },
    { label: "South Sudan",                      code: "SS", flag: "🇸🇸" },
    { label: "Spain",                            code: "ES", flag: "🇪🇸" },
    { label: "Sri Lanka",                        code: "LK", flag: "🇱🇰" },
    { label: "Sudan",                            code: "SD", flag: "🇸🇩" },
    { label: "Suriname",                         code: "SR", flag: "🇸🇷" },
    { label: "Sweden",                           code: "SE", flag: "🇸🇪" },
    { label: "Switzerland",                      code: "CH", flag: "🇨🇭" },
    { label: "Syria",                            code: "SY", flag: "🇸🇾" },
    { label: "Tajikistan",                       code: "TJ", flag: "🇹🇯" },
    { label: "Tanzania",                         code: "TZ", flag: "🇹🇿" },
    { label: "Thailand",                         code: "TH", flag: "🇹🇭" },
    { label: "Timor-Leste",                      code: "TL", flag: "🇹🇱" },
    { label: "Togo",                             code: "TG", flag: "🇹🇬" },
    { label: "Tonga",                            code: "TO", flag: "🇹🇴" },
    { label: "Trinidad and Tobago",              code: "TT", flag: "🇹🇹" },
    { label: "Tunisia",                          code: "TN", flag: "🇹🇳" },
    { label: "Türkiye",                          code: "TR", flag: "🇹🇷" },
    { label: "Turkmenistan",                     code: "TM", flag: "🇹🇲" },
    { label: "Tuvalu",                           code: "TV", flag: "🇹🇻" },
    { label: "Uganda",                           code: "UG", flag: "🇺🇬" },
    { label: "Ukraine",                          code: "UA", flag: "🇺🇦" },
    { label: "United Arab Emirates",             code: "AE", flag: "🇦🇪" },
    { label: "United Kingdom",                   code: "GB", flag: "🇬🇧" },
    { label: "United States",                    code: "US", flag: "🇺🇸" },
    { label: "Uruguay",                          code: "UY", flag: "🇺🇾" },
    { label: "Uzbekistan",                       code: "UZ", flag: "🇺🇿" },
    { label: "Vanuatu",                          code: "VU", flag: "🇻🇺" },
    { label: "Venezuela",                        code: "VE", flag: "🇻🇪" },
    { label: "Vietnam",                          code: "VN", flag: "🇻🇳" },
    { label: "Yemen",                            code: "YE", flag: "🇾🇪" },
    { label: "Zambia",                           code: "ZM", flag: "🇿🇲" },
    { label: "Zimbabwe",                         code: "ZW", flag: "🇿🇼" },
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
                                setFormData("country", val?.label ?? "");
                                if (val?.code === "PH" && !ibpAttempted) {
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
