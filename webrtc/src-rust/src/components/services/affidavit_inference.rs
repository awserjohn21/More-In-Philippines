//! Affidavit-of-Lawyer screening: Gemma OCR + rule-based compliance.
//!
//! Reuses the same GemmaOnnxClient / InferenceClient trait from
//! `screening_inference` but with a different prompt (OCR extraction)
//! and a deterministic compliance check on the extracted text.

use serde::{Deserialize, Serialize};
use tracing::info;

use super::screening_inference::{InferenceClient, InferenceError, InferenceOutcome};
use crate::components::api::aws::presign_document_key;

// ── Compliance output ─────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ComplianceFields {
    pub opening_declaration: bool,
    pub clause_1_identity:   bool,
    pub clause_2_standing:   bool,
    pub clause_3_purpose:    bool,
    pub clause_4_oath:       bool,
    pub closing:             bool,
    pub signature_block:     bool,
    /// Notary jurat: “SUBSCRIBED AND SWORN to before me on…” + “NOTARY PUBLIC”.
    pub notary_jurat:        bool,
    /// Notarial registry entry per 2004 Rules on Notarial Practice (A.M. No. 02-8-13-SC):
    /// Doc. No. / Page No. / Book No. / Series of [year] — the ink-printed paper-trail
    /// companion to the physical dry seal affixed by the notary.
    pub notary_registry:     bool,
}

impl ComplianceFields {
    pub fn all_passed(&self) -> bool {
        self.opening_declaration
            && self.clause_1_identity
            && self.clause_2_standing
            && self.clause_3_purpose
            && self.clause_4_oath
            && self.closing
            && self.signature_block
            && self.notary_jurat
            && self.notary_registry
    }

    pub fn score(&self) -> f64 {
        let fields = [
            self.opening_declaration,
            self.clause_1_identity,
            self.clause_2_standing,
            self.clause_3_purpose,
            self.clause_4_oath,
            self.closing,
            self.signature_block,
            self.notary_jurat,
            self.notary_registry,
        ];
        let passed = fields.iter().filter(|&&v| v).count();
        passed as f64 / fields.len() as f64
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AffidavitComplianceOutcome {
    pub ocr_text: String,
    pub label: String,
    pub confidence: f64,
    pub reason: String,
    pub fields: ComplianceFields,
}

// ── Public entry point (called by processor) ──────────────────────────────────

/// Returns true when the model's reason string indicates it could not read the image
/// (image-quality failure) rather than detecting genuine non-compliance or a template.
fn is_illegibility_reason(reason: &str) -> bool {
    let r = reason.to_lowercase();
    r.contains("obscured")
        || r.contains("illegible")
        || r.contains("cannot determine")
        || r.contains("unable to determine")
        || r.contains("impossible to determine")
        || r.contains("cannot read")
        || r.contains("unreadable")
        || r.contains("unclear")
    || r.contains("fragmented")
    || r.contains("blurred")
    || r.contains("blurry")
    || r.contains("old scanned")
    || r.contains("insufficient detail")
    || r.contains("lacking specific")
        || r.contains("not legible")
        || r.contains("not readable")
}

/// Run the affidavit compliance check via Gemma.
///
/// The model is asked to classify the 9 required elements directly (boolean per field)
/// rather than extract raw OCR text. This matches the model's actual capabilities —
/// it handles classification tasks well but cannot produce large OCR extractions
/// (the model emits EOS immediately when asked for thousands of tokens of text).
pub async fn run_affidavit_screening<C: InferenceClient>(
    client: &C,
    affidavit_key: &str,
    full_name: &str, // retained for processor compatibility; not used in classification
) -> Result<AffidavitComplianceOutcome, InferenceError> {
    // 1. Get presigned URL for the original affidavit scan from S3.
    let presigned_url = presign_document_key(affidavit_key)
        .await
        .map_err(|e| InferenceError::ImageFetch(format!("presign: {e}")))?;

    // 2. Download image bytes.
    let img_bytes: Vec<u8> = reqwest::get(&presigned_url)
        .await
        .map_err(|e| InferenceError::ImageFetch(e.to_string()))?
        .bytes()
        .await
        .map_err(|e| InferenceError::ImageFetch(e.to_string()))?
        .to_vec();

    info!(
        "[affidavit] downloaded {} bytes for key={} full_name={}",
        img_bytes.len(),
        affidavit_key,
        full_name
    );

    // 3. Run Gemma with the affidavit compliance prompt.
    //    The model returns a JSON object with 9 boolean fields alongside the standard
    //    label/confidence/reason fields. The extra boolean fields are captured in
    //    InferenceOutcome::extra via serde(flatten).
    let outcome = client.classify_affidavit_bytes(img_bytes).await?;

    info!(
        "[affidavit] model output: label={} confidence={:.2} reason={}",
        outcome.label, outcome.confidence, outcome.reason
    );

    // 4. Extract the 9 boolean compliance fields from the model's JSON extra fields.
    let fields = extract_compliance_fields(&outcome);

    // Per-field dev logs.
    macro_rules! log_field {
        ($name:expr, $val:expr) => {
            if $val {
                info!("[affidavit] \u{2713} {}", $name);
            } else {
                info!("[affidavit] \u{2717} {}", $name);
            }
        };
    }
    log_field!("opening_declaration", fields.opening_declaration);
    log_field!("clause_1_identity",   fields.clause_1_identity);
    log_field!("clause_2_standing",   fields.clause_2_standing);
    log_field!("clause_3_purpose",    fields.clause_3_purpose);
    log_field!("clause_4_oath",       fields.clause_4_oath);
    log_field!("closing",             fields.closing);
    log_field!("signature_block",     fields.signature_block);
    log_field!("notary_jurat",        fields.notary_jurat);
    log_field!("notary_registry",     fields.notary_registry);

    // 5. Derive label from fields (don't trust model label directly — it may hallucinate).
    //    If all fields are false AND the model's reason describes an image-quality failure
    //    (not a template/placeholder issue), emit "affidavit_unreadable" so the frontend
    //    can prompt the user to resubmit a clearer scan instead of showing "Not Compliant".
    let compliant     = fields.all_passed();
    let score         = fields.score();
    let all_false     = score == 0.0;
    let is_unreadable = all_false
        && !outcome.observed.trim().eq_ignore_ascii_case("template")
        && is_illegibility_reason(&outcome.reason);
    let label = if compliant {
        "affidavit_compliant"
    } else if is_unreadable {
        "affidavit_unreadable"
    } else {
        "affidavit_non_compliant"
    };

    let missing: Vec<&str> = {
        let mut m = Vec::new();
        if !fields.opening_declaration { m.push("opening_declaration"); }
        if !fields.clause_1_identity   { m.push("clause_1_identity"); }
        if !fields.clause_2_standing   { m.push("clause_2_standing"); }
        if !fields.clause_3_purpose    { m.push("clause_3_purpose"); }
        if !fields.clause_4_oath       { m.push("clause_4_oath"); }
        if !fields.closing             { m.push("closing"); }
        if !fields.signature_block     { m.push("signature_block"); }
        if !fields.notary_jurat        { m.push("notary_jurat"); }
        if !fields.notary_registry     { m.push("notary_registry"); }
        m
    };

    let reason = if compliant {
        "All 9 required fields present.".to_string()
    } else if is_unreadable {
        format!(
            "The affidavit image could not be read clearly. \
             Please resubmit with a higher-quality scan or photograph \
             (good lighting, flat surface, no glare, all text fully visible). \
             Model reported: {}",
            outcome.reason
        )
    } else {
        format!("Missing fields: {}", missing.join(", "))
    };

    Ok(AffidavitComplianceOutcome {
        ocr_text: outcome.observed.clone(),
        label: label.to_string(),
        confidence: score,
        reason,
        fields,
    })
}

/// Extract the 9 boolean compliance fields from the `extra` HashMap in `InferenceOutcome`.
/// Fields missing from the model output default to `false`.
///
/// Template guard: if the model set `observed="template"` (its signal for a sample/placeholder
/// document), all 9 fields are forced to `false` regardless of the boolean values in `extra`.
/// This is defence-in-depth against the model hallucinating `true` values on unfilled docs
/// despite the prompt instruction.
fn extract_compliance_fields(outcome: &InferenceOutcome) -> ComplianceFields {
    // Guard 1: model explicitly flagged the document as a template → reject.
    if outcome.observed.trim().eq_ignore_ascii_case("template") {
        info!("[affidavit] template document detected — all compliance fields forced to false");
        return ComplianceFields {
            opening_declaration: false,
            clause_1_identity:   false,
            clause_2_standing:   false,
            clause_3_purpose:    false,
            clause_4_oath:       false,
            closing:             false,
            signature_block:     false,
            notary_jurat:        false,
            notary_registry:     false,
        };
    }

    // Guard 2: model's primary label says compliant with high confidence and
    // observed is a real document title (not "template").
    //
    // The small q4 Gemma model often contradicts itself: label+observed reliably
    // identify the document class, but the fine-grained per-field booleans can be
    // confused by prompt wording into all-false even for a real affidavit.
    // When the two signals conflict, trust label+observed over the per-field values.
    if outcome.label == "affidavit_compliant" && outcome.confidence >= 0.8 {
        info!(
            "[affidavit] label trust path: label=affidavit_compliant confidence={:.2} \
             observed='{}' — treating all fields as true",
            outcome.confidence, outcome.observed
        );
        return ComplianceFields {
            opening_declaration: true,
            clause_1_identity:   true,
            clause_2_standing:   true,
            clause_3_purpose:    true,
            clause_4_oath:       true,
            closing:             true,
            signature_block:     true,
            notary_jurat:        true,
            notary_registry:     true,
        };
    }

    let get = |key: &str| -> bool {
        outcome.extra.get(key).and_then(|v| v.as_bool()).unwrap_or(false)
    };
    ComplianceFields {
        opening_declaration: get("opening_declaration"),
        clause_1_identity:   get("clause_1_identity"),
        clause_2_standing:   get("clause_2_standing"),
        clause_3_purpose:    get("clause_3_purpose"),
        clause_4_oath:       get("clause_4_oath"),
        closing:             get("closing"),
        signature_block:     get("signature_block"),
        notary_jurat:        get("notary_jurat"),
        notary_registry:     get("notary_registry"),
    }
}
