import { Box, Checkbox, Divider, FormControlLabel, IconButton, TextField, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";

import {
  GROUND_LABELS,
  REQUIRED_FIELDS,
  type DeclarationDraft,
  type DeclarationGrounds,
} from "./declarationForm";

/**
 * Annex "B" — Qualified Beneficiary Declaration, sections 1-5, as a fillable form.
 *
 * Replaces the download/print/notarise/scan round trip the pro-bono modal asks for today.
 * Section numbering, ordering and the bilingual labels follow the printed instrument so a
 * client filling this in can follow along with the paper, and so the reviewer reads the
 * answers in the statutory sequence.
 *
 * §6 (date of execution/signature) and §7 (jurat) are deliberately absent — whether an
 * in-app declaration is notarised at all is an open product/legal decision, and building a
 * signature block before that is settled would bake in the answer.
 */
interface Props {
  value: DeclarationDraft;
  onChange: (next: DeclarationDraft) => void;
  disabled?: boolean;
  /**
   * Which required fields to mark as missing. Empty until the first submit attempt, so the
   * form does not open covered in errors for answers nobody has had a chance to give — the
   * required marks are visible from the start, the red is earned.
   */
  missing?: readonly (keyof DeclarationDraft)[];
}

/** Section heading with its number, matching the boxed numerals on the paper form. */
function SectionHeading({ number, en, tl }: { number: number; en: string; tl?: string }) {
  return (
    <Box sx={{ mt: 3, mb: 1.5 }}>
      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
        {number}. {en}
      </Typography>
      {tl && (
        <Typography variant="caption" color="text.secondary" sx={{ fontStyle: "italic" }}>
          {tl}
        </Typography>
      )}
    </Box>
  );
}

const REQUIRED_KEYS = new Set(REQUIRED_FIELDS.map((f) => f.key));

export default function QualifiedBeneficiaryForm({ value, onChange, disabled = false, missing = [] }: Props) {
  const missingSet = new Set(missing);
  const setField = <K extends keyof DeclarationDraft>(key: K, next: DeclarationDraft[K]) =>
    onChange({ ...value, [key]: next });

  const setGround = (key: keyof DeclarationGrounds, checked: boolean) =>
    onChange({ ...value, grounds: { ...value.grounds, [key]: checked } });

  const setDocument = (index: number, text: string) => {
    const next = [...value.supporting_documents];
    next[index] = text;
    setField("supporting_documents", next);
  };

  /** Bilingual label, stacked, so the field reads the way the printed cell does. */
  const bilingual = (en: string, tl: string) => (
    <Box component="span">
      {en}
      <Box component="span" sx={{ fontStyle: "italic", opacity: 0.7 }}>{` · ${tl}`}</Box>
    </Box>
  );

  const textField = (
    key: keyof DeclarationDraft,
    en: string,
    tl: string,
    opts: { multiline?: boolean; rows?: number } = {},
  ) => {
    const isMissing = missingSet.has(key);
    return (
      <TextField
        fullWidth
        size="small"
        disabled={disabled}
        required={REQUIRED_KEYS.has(key)}
        error={isMissing}
        helperText={isMissing ? "Required" : undefined}
        label={bilingual(en, tl)}
        value={value[key] as string}
        onChange={(e) => setField(key, e.target.value as DeclarationDraft[typeof key])}
        multiline={opts.multiline}
        minRows={opts.rows}
        sx={{ mb: 2 }}
      />
    );
  };

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>
        Qualified Beneficiary Declaration
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Annex &ldquo;B&rdquo; of the ULAS Rules Manual. Declare the following to be true and
        correct. Put <strong>N/A</strong> in any box that does not apply to you.
      </Typography>
      <Divider />

      {/* Venue and declarant — the form's opening paragraph, before the numbered table. */}
      <SectionHeading number={0} en="Declarant" tl="Nagsasalaysay" />
      {textField("city", "City", "Lungsod")}
      {textField("full_name", "Full name", "Pangalan")}
      {textField("residence", "Residence", "Tirahan")}

      <Divider />
      <SectionHeading number={1} en="Personal Details" tl="Mga Personal na Detalye" />
      {textField("contact_number", "Contact no.", "Telepono")}
      {textField("sources_of_income", "Source/s of income", "Kabuhayan / Trabaho")}
      {textField("employer_name", "Name of employer, if any", "Pangalan ng employer, kung mayroon")}
      {textField("position_in_employment", "Position in employment", "Posisyon sa trabaho")}
      {textField("combined_monthly_family_income", "Combined monthly family income", "Buwanang kita ng pamilya")}
      {/* The form defines "family" in a footnote; a client cannot answer the income box
          correctly without it, so it is stated here rather than left on the paper. */}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
        &ldquo;Family&rdquo; includes the parents, sibling/s, spouse, and child/children of the
        applicant. <em>Kabilang sa &ldquo;pamilya&rdquo; ang mga magulang, kapatid, asawa, at anak
        ng aplikante.</em>
      </Typography>

      <Divider />
      <SectionHeading
        number={2}
        en="Brief Description of the Legal Aid Services Sought"
        tl="Maikling Pagsasalaysay ng Tulong Legal na Nais Matanggap"
      />
      {textField("legal_aid_services_sought", "Legal aid sought", "Tulong legal na hinihiling", { multiline: true, rows: 4 })}

      <Divider />
      <SectionHeading
        number={3}
        en="Grounds Applied for as a Qualified Beneficiary"
        tl="Batayan ng Aplikasyon bilang Qualified Beneficiary"
      />
      <Typography variant="body2" sx={{ mb: 1 }}>
        I am applying as a Qualified Beneficiary under the ULAS Rules based on the ground/s that
      </Typography>
      {/* Multi-select: the paper allows any combination, and each box's answer is recorded
          either way — an unticked ground is a declined one, not an unanswered one. */}
      {missingSet.has("grounds") && (
        <Typography variant="caption" color="error" sx={{ display: "block", mb: 1 }}>
          Select at least one ground.
        </Typography>
      )}
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, mb: 1 }}>
        {GROUND_LABELS.map((ground) => (
          <FormControlLabel
            key={ground.key}
            sx={{ alignItems: "flex-start", m: 0 }}
            control={
              <Checkbox
                sx={{ pt: 0.25 }}
                disabled={disabled}
                checked={value.grounds[ground.key]}
                onChange={(e) => setGround(ground.key, e.target.checked)}
              />
            }
            label={
              <Box>
                <Typography variant="body2">{ground.en}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontStyle: "italic" }}>
                  {ground.tl}
                </Typography>
              </Box>
            }
          />
        ))}
      </Box>

      <Divider />
      <SectionHeading
        number={4}
        en="Explanation of Applicable Ground"
        tl="Ipaliwanag ang batayan ng aplikasyon"
      />
      {textField(
        "explanation_of_applicable_ground",
        "Explain your circumstances in support of the ground/s selected above",
        "Kalagayang pinansyal ng aplikante",
        { multiline: true, rows: 4 },
      )}

      <Divider />
      <SectionHeading
        number={5}
        en="Supporting Documents Presented, if any"
        tl="Mga dokumentong kalakip ng aplikasyon, kung mayroon man"
      />
      {/* A list, because the reviewer renders an array as a bulleted list and numbers a list
          of objects — one free-text blob would arrive as a single run-on line. */}
      {value.supporting_documents.map((doc, index) => (
        <Box key={index} sx={{ display: "flex", gap: 1, mb: 1 }}>
          <TextField
            fullWidth
            size="small"
            disabled={disabled}
            label={`Document ${index + 1}`}
            value={doc}
            onChange={(e) => setDocument(index, e.target.value)}
          />
          <IconButton
            aria-label={`Remove document ${index + 1}`}
            disabled={disabled}
            onClick={() =>
              setField(
                "supporting_documents",
                value.supporting_documents.filter((_, i) => i !== index),
              )
            }
          >
            <DeleteOutlineIcon />
          </IconButton>
        </Box>
      ))}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
        <IconButton
          aria-label="Add supporting document"
          disabled={disabled}
          onClick={() => setField("supporting_documents", [...value.supporting_documents, ""])}
        >
          <AddIcon />
        </IconButton>
        <Typography variant="body2" color="text.secondary">
          Add a supporting document
        </Typography>
      </Box>
    </Box>
  );
}
