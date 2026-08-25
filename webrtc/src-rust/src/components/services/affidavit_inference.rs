//! Affidavit-of-Lawyer screening: Gemma OCR + rule-based compliance.
//!
//! Reuses the same GemmaOnnxClient / InferenceClient trait from
//! `screening_inference` but with a different prompt (OCR extraction)
//! and a deterministic compliance check on the extracted text.

use serde::{Deserialize, Serialize};
use tracing::{info, warn};

use super::screening_inference::{
    detect_notary_seal_in_embossed, enhance_for_dry_seal, InferenceClient, InferenceError,
    InferenceOutcome, SealDetectionResult,
};
use crate::components::api::aws::presign_document_key;
use crate::components::services::storage;

// ── Compliance output ─────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ComplianceFields {
    pub opening_declaration: bool,
    pub clause_1_identity: bool,
    pub clause_2_standing: bool,
    pub clause_3_purpose: bool,
    pub clause_4_oath: bool,
    pub closing: bool,
    pub signature_block: bool,
    /// Notary jurat: “SUBSCRIBED AND SWORN to before me on…” + “NOTARY PUBLIC”.
    pub notary_jurat: bool,
    /// Notarial registry entry per 2004 Rules on Notarial Practice (A.M. No. 02-8-13-SC):
    /// Doc. No. / Page No. / Book No. / Series of [year] — the ink-printed paper-trail
    /// companion to the physical dry seal affixed by the notary.
    pub notary_registry: bool,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seal_detection: Option<SealDetectionResult>,
}

// ── Public entry point (called by processor) ──────────────────────────────────

fn all_false_fields() -> ComplianceFields {
    ComplianceFields {
        opening_declaration: false,
        clause_1_identity: false,
        clause_2_standing: false,
        clause_3_purpose: false,
        clause_4_oath: false,
        closing: false,
        signature_block: false,
        notary_jurat: false,
        notary_registry: false,
    }
}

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

/// Returns true when the model's explanation reads like a template / placeholder rejection.
fn is_template_reason(reason: &str) -> bool {
    let r = reason.to_lowercase();
    [
        "template",
        "placeholder",
        "placeholders",
        "blank form",
        "blank document",
        "sample document",
        "sample affidavit",
        "unfilled",
        "not filled",
        "fill in",
        "filled-in blanks",
        "heavily redacted",
    ]
    .iter()
    .any(|term| r.contains(term))
}

fn has_placeholder_markers(text: &str) -> bool {
    let r = text.to_lowercase();
    (r.contains('[') && r.contains(']'))
        || r.contains("[name]")
        || r.contains("[full name]")
        || r.contains("[date]")
        || r.contains("[address]")
        || r.contains("[signature]")
}

fn is_hard_template_reason(reason: &str) -> bool {
    let r = reason.to_lowercase();

    let has_negated_template_phrase = [
        "rather than a blank template",
        "rather than blank template",
        "rather than a template",
        "not a blank template",
        "not blank template",
        "not a template",
    ]
    .iter()
    .any(|phrase| r.contains(phrase));

    if has_negated_template_phrase {
        return false;
    }

    [
        "is a template",
        "this is a template",
        "appears to be a template",
        "blank form",
        "blank template",
        "sample template",
        "placeholder",
        "placeholders",
        "unfilled",
        "not filled",
        "fill in",
    ]
    .iter()
    .any(|term| r.contains(term))
}

fn has_hard_template_markers(outcome: &InferenceOutcome) -> bool {
    has_placeholder_markers(&outcome.observed)
        || has_placeholder_markers(&outcome.reason)
        || is_hard_template_reason(&outcome.reason)
}

fn has_incomplete_document_markers(text: &str) -> bool {
    let r = text.to_lowercase();

    let has_negated_incomplete_phrase = [
        "not cropped",
        "not cut off",
        "not cutoff",
        "not truncated",
        "fully visible",
        "complete document",
        "all sections visible",
    ]
    .iter()
    .any(|phrase| r.contains(phrase));

    if has_negated_incomplete_phrase {
        return false;
    }

    [
        "cropped",
        "crop",
        "cut off",
        "cutoff",
        "truncated",
        "partial document",
        "partial image",
        "partially filled",
        "partially filled-in",
        "partially completed",
        "partially complete",
        "partially shown",
        "partially captured",
        "partially visible",
        "not fully visible",
        "missing section",
        "section missing",
        "incomplete document",
        "incomplete affidavit",
        "legal document appears partial",
        "partial legal document",
        "lower portion missing",
        "upper portion missing",
        "bottom part missing",
        "top part missing",
        "edge missing",
        "page cut",
        "half page",
        "portion missing",
    ]
    .iter()
    .any(|term| r.contains(term))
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
    // ── Image fetch: PostgreSQL placeholder path vs AWS S3 path ─────────────────
    //
    // TEMPORARY — AWS S3 DISABLED:
    // When the affidavit_key is a base64 data URL (starts with "data:"), the image
    // was stored directly in PostgreSQL instead of S3. Decode it in-process.
    // When S3 is restored, keys will be plain S3 object paths (e.g. "affidavit-uploads/uuid.jpg")
    // and the else branch below handles them. No other code needs to change on S3 restore —
    // just update affidavitApi.ts on the frontend to re-enable the S3 upload block.
    let img_bytes: Vec<u8> = if affidavit_key.starts_with("data:") {
        // PostgreSQL placeholder: decode base64 data URL directly (no S3 download).
        let b64 = affidavit_key
            .split_once(',')
            .map(|x| x.1)
            .ok_or_else(|| InferenceError::ImageFetch("malformed base64 data URL".into()))?;
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| InferenceError::ImageFetch(format!("base64 decode: {e}")))?
    } else {
        // ── AWS S3 path (active when credentials are configured) ──────────────
        // 1. Get presigned URL for the affidavit scan from S3.
        let presigned_url = presign_document_key(affidavit_key, storage::identity_bucket())
            .await
            .map_err(|e| InferenceError::ImageFetch(format!("presign: {e}")))?;
        // 2. Download image bytes.
        reqwest::get(&presigned_url)
            .await
            .map_err(|e| InferenceError::ImageFetch(e.to_string()))?
            .error_for_status()
            .map_err(|e| {
                InferenceError::ImageFetch(format!(
                    "S3 fetch failed: HTTP {}",
                    e.status()
                        .map(|s| s.as_u16().to_string())
                        .unwrap_or_else(|| "unknown".into())
                ))
            })?
            .bytes()
            .await
            .map_err(|e| InferenceError::ImageFetch(e.to_string()))?
            .to_vec()
    };

    info!(
        "[affidavit] got {} bytes for key={} full_name={}",
        img_bytes.len(),
        if affidavit_key.starts_with("data:") {
            "<base64-pg>"
        } else {
            affidavit_key
        },
        full_name
    );

    let seal_detection = match enhance_for_dry_seal(&img_bytes)
        .and_then(|enhanced_bytes| detect_notary_seal_in_embossed(&enhanced_bytes))
    {
        Ok(result) => {
            info!(
                "[affidavit] seal detection: status={:?} confidence={:.2} reason={}",
                result.status, result.confidence, result.reason
            );
            Some(result)
        }
        Err(err) => {
            warn!("[affidavit] seal detection skipped: {err}");
            None
        }
    };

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
    log_field!("clause_1_identity", fields.clause_1_identity);
    log_field!("clause_2_standing", fields.clause_2_standing);
    log_field!("clause_3_purpose", fields.clause_3_purpose);
    log_field!("clause_4_oath", fields.clause_4_oath);
    log_field!("closing", fields.closing);
    log_field!("signature_block", fields.signature_block);
    log_field!("notary_jurat", fields.notary_jurat);
    log_field!("notary_registry", fields.notary_registry);

    // 5. Derive label from fields (don't trust model label directly — it may hallucinate).
    //    If all fields are false AND the model's reason describes an image-quality failure
    //    (not a template/placeholder issue), emit "affidavit_unreadable" so the frontend
    //    can prompt the user to resubmit a clearer scan instead of showing "Not Compliant".
    let compliant = fields.all_passed();
    let score = fields.score();
    let all_false = score == 0.0;
    let has_incomplete_markers = has_incomplete_document_markers(&outcome.reason)
        || has_incomplete_document_markers(&outcome.observed);
    let is_unreadable = all_false
        && !outcome.observed.trim().eq_ignore_ascii_case("template")
        && (is_illegibility_reason(&outcome.reason) || has_incomplete_markers);
    let label = if compliant {
        "affidavit_compliant"
    } else if is_unreadable {
        "affidavit_unreadable"
    } else {
        "affidavit_non_compliant"
    };

    let missing: Vec<&str> = {
        let mut m = Vec::new();
        if !fields.opening_declaration {
            m.push("opening_declaration");
        }
        if !fields.clause_1_identity {
            m.push("clause_1_identity");
        }
        if !fields.clause_2_standing {
            m.push("clause_2_standing");
        }
        if !fields.clause_3_purpose {
            m.push("clause_3_purpose");
        }
        if !fields.clause_4_oath {
            m.push("clause_4_oath");
        }
        if !fields.closing {
            m.push("closing");
        }
        if !fields.signature_block {
            m.push("signature_block");
        }
        if !fields.notary_jurat {
            m.push("notary_jurat");
        }
        if !fields.notary_registry {
            m.push("notary_registry");
        }
        m
    };

    let reason = if compliant {
        "All 9 required fields present.".to_string()
    } else if is_unreadable {
        format!(
            "The affidavit image appears incomplete or could not be read clearly. \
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
        seal_detection,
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
        return all_false_fields();
    }

    let incomplete_markers = has_incomplete_document_markers(&outcome.reason)
        || has_incomplete_document_markers(&outcome.observed);

    // Guard 1b: strong template markers in observed/reason → reject.
    if has_hard_template_markers(outcome) {
        info!("[affidavit] hard template markers detected — all compliance fields forced to false");
        return all_false_fields();
    }

    // Guard 2: incompleteness markers (cropped/partial/missing sections) → reject field pass.
    if incomplete_markers {
        info!("[affidavit] incompleteness detected — all compliance fields forced to false");
        return all_false_fields();
    }

    // Informational log: note when reason sounds template-like but observed/label say compliant.
    // We do NOT gate on reason here because the small q4 Gemma model frequently uses phrases like
    // "template-like structure" or "follows a standard template format" on real filled-in documents.
    // Template detection is handled exclusively by Guard 1 (observed == "template").
    if is_template_reason(&outcome.reason) && outcome.label == "affidavit_compliant" {
        info!(
            "[affidavit] note: reason sounds template-like ('{}') but observed='{}' label='{}' — \
             relying on observed/label (not reason) for template detection",
            outcome.reason, outcome.observed, outcome.label
        );
    }

    info!(
        "[affidavit] field-based path: label='{}' confidence={:.2} observed='{}'",
        outcome.label, outcome.confidence, outcome.observed,
    );

    let get = |key: &str| -> bool {
        outcome
            .extra
            .get(key)
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
    };
    ComplianceFields {
        opening_declaration: get("opening_declaration"),
        clause_1_identity: get("clause_1_identity"),
        clause_2_standing: get("clause_2_standing"),
        clause_3_purpose: get("clause_3_purpose"),
        clause_4_oath: get("clause_4_oath"),
        closing: get("closing"),
        signature_block: get("signature_block"),
        notary_jurat: get("notary_jurat"),
        notary_registry: get("notary_registry"),
    }
}
