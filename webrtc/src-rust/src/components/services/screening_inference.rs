//! Gemma-4-E2B-IT ONNX certificate-of-indigency classifier.
//!
//! Three ONNX sessions (loaded once at start-up, CPU):
//!   1. vision_encoder       – pixel patches  → image feature vectors
//!   2. embed_tokens         – token ids      → embeddings + per-layer inputs
//!   3. decoder_model_merged – transformer decoder with KV-cache
//!
//! Image preprocessing (verified against processor_config.json):
//!   Resize to 480×672 (W×H), divide rgb values by 255 (no mean/std normalization).
//!   Extract 30×42 = 1 260 non-overlapping 16×16 patches in HWC-flattened order (row → col → RGB).
//!   Vision encoder produces 140 image feature vectors (shape [140, 1536]).
//!
//! Prompt layout:
//!   [BOS] [<start_of_turn>user\n] [IMAGE_TOKEN_ID × 140] [instruction]
//!   [<end_of_turn>\n<start_of_turn>model\n]
//!
//! Image feature vectors are injected in-place at IMAGE_TOKEN_ID positions after
//! embed_tokens runs, before the first decoder call.

use std::{
    borrow::Cow,
    path::Path,
    sync::{Arc, Mutex},
};
use tracing::info;

use ndarray::{s, Array, Array2, Array3, ArrayD, IxDyn};
use ort::{
    session::{builder::GraphOptimizationLevel, Session},
    value::{DynValue, Tensor},
};
use serde::{Deserialize, Serialize};
use tokenizers::Tokenizer;

// ── Constants (all verified from model files and Python inspection) ───────────

const IMAGE_TOKEN_ID: i64 = 258_880;
const IMAGE_SEQ_LEN: usize = 140; // vision_encoder_q4.onnx actually outputs 140 rows (confirmed by runtime; processor_config.json value of 280 applies to the non-quantised HF model)
const BOS_TOKEN: i64 = 2;
const EOS_TOKEN_IDS: &[i64] = &[1, 106, 50];
const MAX_GEN_TOKENS: usize = 900;
const NUM_LAYERS: usize = 15;

// KV head dimension per layer; layers 4, 9, 14 are 512; all others 256.
const KV_HEAD_DIMS: [usize; NUM_LAYERS] = [
    256, 256, 256, 256, 512, 256, 256, 256, 256, 512, 256, 256, 256, 256, 512,
];

// Image size that produces exactly 280 tokens after 3×3 pool stride-2.
const IMG_W: u32 = 480;
const IMG_H: u32 = 672;
const PATCH: u32 = 16;
const PX: usize = (IMG_W / PATCH) as usize; // 30
const PY: usize = (IMG_H / PATCH) as usize; // 42
const NP: usize = PX * PY; // 1260

const AFFIDAVIT_FIELD_KEYS: &[&str] = &[
    "opening_declaration",
    "clause_1_identity",
    "clause_2_standing",
    "clause_3_purpose",
    "clause_4_oath",
    "closing",
    "signature_block",
    "notary_jurat",
    "notary_registry",
];

// Instruction placed after the 140 image tokens.
const INSTRUCTION: &str = "\nExamine this image.\n\n\
     Q1: Is this a photograph of a person, animal, or real-world scene (not a document)?\n\
     If YES → label must be \"not_certificate_of_indigency\".\n\n\
     Q2: If it is a document, read the title printed at the very top of the page.\n\
     Write that exact title in \"observed\".\n\n\
     Only use label \"certificate_of_indigency\" when you can clearly read the title\n\
     \"Certificate of Indigency\" or \"Sertipiko ng Pagiging Mahirap\" AND\n\
     the body text certifies the person is poor AND signed by a Punong Barangay.\n\n\
     Default label is \"not_certificate_of_indigency\" for any photo, any other\n\
     document type, or if you cannot read the title clearly.\n\n\
     Reply with ONLY valid JSON:\n\
     {\"observed\":\"exact title text, or 'photo' if not a document\",\
      \"label\":\"not_certificate_of_indigency\",\
      \"confidence\":0.9,\
      \"reason\":\"brief reason\"}\n";

/// Affidavit-of-Lawyer compliance prompt — instructs the model to check whether each
/// of 9 required elements is present with REAL content in the document.
///
/// Per-field criteria are spelled out so the model applies consistent, observable tests:
///  - opening_declaration: name, citizenship, address, and sworn-statement language.
///  - clause_1_identity:   professional ID card with real name and credentials visible.
///  - clause_2_standing:   "duly admitted", "active", "in good standing", or "licensed".
///  - clause_3_purpose:    purpose of affidavit stated (not blank or vague).
///  - clause_4_oath:       "declare under oath", "under penalty of perjury", or equivalent.
///  - closing:             "IN WITNESS WHEREOF" + date + location + affiant signature.
///  - signature_block:     affiant's handwritten signature (not printed text, not [SIGNATURE]).
///  - notary_jurat:        "SUBSCRIBED AND SWORN" + notary's signature + notary name.
///  - notary_registry:     "Doc. No." / "Page No." / "Book No." / "Series of" all visible.
///
/// Cropping rule: if the document is cut off and a section is not visible, mark it false.
/// Template rule: placeholders like [NAME] [DATE] [COUNTRY] are NOT real content → false.
pub(crate) const AFFIDAVIT_OCR_INSTRUCTION: &str =
    "\nExamine this affidavit image carefully.\n\n\
     Decide whether it is a real completed Affidavit of Lawyer or a blank/template document.\n\
     A real completed affidavit has actual names, dates, signatures, and notary details visible.\n\
     Slight blur is acceptable if the document is clearly filled in.\n\n\
     Mark each section true ONLY when real filled-in content is clearly present:\n\
     - opening_declaration: name, citizenship, address, and sworn-statement language visible.\n\
     - clause_1_identity: professional ID card (e.g. IBP card) with real name and credentials shown.\n\
     - clause_2_standing: text stating \"duly admitted\", \"active\", \"in good standing\", or \"licensed\".\n\
     - clause_3_purpose: purpose of the affidavit is stated (not blank or generic).\n\
     - clause_4_oath: oath language such as \"declare under oath\" or similar affirmation.\n\
     - closing: \"IN WITNESS WHEREOF\" text + date + location + affiant signature visible.\n\
     - signature_block: affiant's handwritten signature (not printed text, not [SIGNATURE]).\n\
     - notary_jurat: \"SUBSCRIBED AND SWORN\" + notary signature + notary name readable.\n\
     - notary_registry: Doc. No. / Page No. / Book No. / Series of — all four visible.\n\n\
     If the document is cropped and any section above is cut off or not visible, set it false.\n\n\
     If the document is a blank or sample template with placeholders such as\n\
     [NAME], [DATE], [COUNTRY], [ADDRESS], [SIGNATURE], or similar unfilled blanks,\n\
     set observed=\"template\", label=\"affidavit_non_compliant\", and all boolean fields false.\n\n\
     For a real completed affidavit with all 9 sections present, use label=\"affidavit_compliant\".\n\n\
     Reply with ONLY valid JSON (for a real completed affidavit the boolean fields are true):\
     {\"observed\":\"Philippine Affidavit of Lawyer\",\
      \"label\":\"affidavit_compliant\",\
      \"confidence\":0.9,\"reason\":\"brief reason\",\
      \"opening_declaration\":true,\"clause_1_identity\":true,\
      \"clause_2_standing\":true,\"clause_3_purpose\":true,\
      \"clause_4_oath\":true,\"closing\":true,\
      \"signature_block\":true,\"notary_jurat\":true,\"notary_registry\":true}\n";

// Special-token id sequences (verified via Python tokenizer.json analysis):
//   <start_of_turn>user\n
const TURN_USER: &[i64] = &[236820, 3041, 236779, 1340, 236779, 887, 236813, 2364, 107];
//   <end_of_turn>\n<start_of_turn>model\n
const TURN_MODEL: &[i64] = &[
    236820, 643, 236779, 1340, 236779, 887, 236813, 107, 236820, 3041, 236779, 1340, 236779, 887,
    236813, 4368, 107,
];

// ── Error type ────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum InferenceError {
    ModelLoad(String),
    Preprocess(String),
    ImageFetch(String),
    OrtError(String),
    OutputParse(String),
}

impl std::fmt::Display for InferenceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            InferenceError::ModelLoad(s) => write!(f, "model load: {s}"),
            InferenceError::Preprocess(s) => write!(f, "preprocess: {s}"),
            InferenceError::ImageFetch(s) => write!(f, "image fetch: {s}"),
            InferenceError::OrtError(s) => write!(f, "ort: {s}"),
            InferenceError::OutputParse(s) => write!(f, "output parse: {s}"),
        }
    }
}

impl From<ort::Error> for InferenceError {
    fn from(e: ort::Error) -> Self {
        InferenceError::OrtError(e.to_string())
    }
}

// ── Output type ───────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct InferenceOutcome {
    /// Raw text the model read from the document image (chain-of-thought extraction).
    #[serde(default)]
    pub observed: String,
    pub label: String,
    pub confidence: f64,
    pub reason: String,
    /// Extra fields from the model JSON (e.g. the 9 boolean compliance fields returned
    /// by the affidavit prompt). Empty for cert-of-indigency responses.
    #[serde(flatten, default)]
    pub extra: std::collections::HashMap<String, serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "snake_case")]
pub enum SealDetectionStatus {
    Detected,
    Uncertain,
    NotDetected,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SealDetectionResult {
    pub status: SealDetectionStatus,
    pub confidence: f64,
    pub reason: String,
}

// ── Trait (worker-facing, allows test substitution) ───────────────────────────

pub trait InferenceClient: Send + Sync {
    fn classify_certificate(
        &self,
        presigned_url: &str,
    ) -> impl std::future::Future<Output = Result<InferenceOutcome, InferenceError>> + Send;

    /// Run inference on already-downloaded, pre-processed image bytes using the
    /// affidavit OCR prompt. The caller is responsible for any enhancement
    /// (e.g. dry-seal emboss processing) before calling this method.
    fn classify_affidavit_bytes(
        &self,
        img_bytes: Vec<u8>,
    ) -> impl std::future::Future<Output = Result<InferenceOutcome, InferenceError>> + Send;
}

// ── Session holder ────────────────────────────────────────────────────────────

// Session::run() takes &mut self; wrap each in Mutex so they can be shared.
struct InferenceSessions {
    vision: Mutex<Session>,
    embed: Mutex<Session>,
    decoder: Mutex<Session>,
    tokenizer: Tokenizer,
}

// ort::Session contains raw pointers but is documented as Send.
// Mutex<Session> is therefore Send+Sync.
unsafe impl Send for InferenceSessions {}
unsafe impl Sync for InferenceSessions {}

// ── Public client ─────────────────────────────────────────────────────────────

pub struct GemmaOnnxClient {
    sessions: Arc<InferenceSessions>,
    instruction_ids: Vec<i64>, // certificate-of-indigency prompt, pre-tokenized
    affidavit_instruction_ids: Vec<i64>, // affidavit-of-lawyer prompt, pre-tokenized
}

impl GemmaOnnxClient {
    /// Load three ONNX sessions + tokenizer from `model_dir`.
    ///
    /// Expected layout:
    /// ```text
    /// model_dir/tokenizer.json
    /// model_dir/onnx/vision_encoder.onnx
    /// model_dir/onnx/embed_tokens.onnx
    /// model_dir/onnx/decoder_model_merged.onnx
    /// ```
    pub fn load_from_dir(model_dir: impl AsRef<Path>) -> Result<Self, InferenceError> {
        let base = model_dir.as_ref();
        let onnx_dir = base.join("onnx");

        // Bail out before touching ONNX Runtime if the model isn't shipped (e.g. CI).
        // Reaching Session::builder() with no libonnxruntime.so / model present stalls
        // startup and prevents the HTTP server from ever binding.
        if !onnx_dir.is_dir() {
            return Err(InferenceError::ModelLoad(format!(
                "model directory not found: {}",
                onnx_dir.display()
            )));
        }

        let build = |name: &str| -> Result<Session, InferenceError> {
            let p = onnx_dir.join(name);
            Session::builder()
                .map_err(|e| InferenceError::ModelLoad(e.to_string()))?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| InferenceError::ModelLoad(e.to_string()))?
                .commit_from_file(&p)
                .map_err(|e| InferenceError::ModelLoad(format!("{}: {e}", p.display())))
        };

        let vision = build("vision_encoder_q4.onnx")?;
        let embed = build("embed_tokens_q4.onnx")?;
        let decoder = build("decoder_model_merged_q4.onnx")?;

        let tok_path = base.join("tokenizer.json");
        let tokenizer = Tokenizer::from_file(&tok_path)
            .map_err(|e| InferenceError::ModelLoad(format!("{}: {e}", tok_path.display())))?;

        let enc = tokenizer
            .encode(INSTRUCTION, false)
            .map_err(|e| InferenceError::ModelLoad(e.to_string()))?;
        let instruction_ids: Vec<i64> = enc.get_ids().iter().map(|&id| id as i64).collect();

        let aff_enc = tokenizer
            .encode(AFFIDAVIT_OCR_INSTRUCTION, false)
            .map_err(|e| InferenceError::ModelLoad(e.to_string()))?;
        let affidavit_instruction_ids: Vec<i64> =
            aff_enc.get_ids().iter().map(|&id| id as i64).collect();

        Ok(Self {
            sessions: Arc::new(InferenceSessions {
                vision: Mutex::new(vision),
                embed: Mutex::new(embed),
                decoder: Mutex::new(decoder),
                tokenizer,
            }),
            instruction_ids,
            affidavit_instruction_ids,
        })
    }

    fn build_prompt_ids(&self) -> Vec<i64> {
        let mut ids = Vec::with_capacity(
            1 + TURN_USER.len() + IMAGE_SEQ_LEN + self.instruction_ids.len() + TURN_MODEL.len(),
        );
        ids.push(BOS_TOKEN);
        ids.extend_from_slice(TURN_USER);
        ids.extend(std::iter::repeat_n(IMAGE_TOKEN_ID, IMAGE_SEQ_LEN));
        ids.extend_from_slice(&self.instruction_ids);
        ids.extend_from_slice(TURN_MODEL);
        ids
    }

    fn build_affidavit_prompt_ids(&self) -> Vec<i64> {
        let mut ids = Vec::with_capacity(
            1 + TURN_USER.len()
                + IMAGE_SEQ_LEN
                + self.affidavit_instruction_ids.len()
                + TURN_MODEL.len(),
        );
        ids.push(BOS_TOKEN);
        ids.extend_from_slice(TURN_USER);
        ids.extend(std::iter::repeat_n(IMAGE_TOKEN_ID, IMAGE_SEQ_LEN));
        ids.extend_from_slice(&self.affidavit_instruction_ids);
        ids.extend_from_slice(TURN_MODEL);
        ids
    }
}

impl InferenceClient for GemmaOnnxClient {
    async fn classify_certificate(
        &self,
        presigned_url: &str,
    ) -> Result<InferenceOutcome, InferenceError> {
        let img_bytes = reqwest::get(presigned_url)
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
            .to_vec();

        let sessions = Arc::clone(&self.sessions);
        let prompt_ids = self.build_prompt_ids();

        // ONNX inference is CPU-bound; run on the blocking thread pool.
        tokio::task::spawn_blocking(move || run_inference_sync(&sessions, &prompt_ids, &img_bytes))
            .await
            .map_err(|e| InferenceError::OrtError(e.to_string()))?
    }

    async fn classify_affidavit_bytes(
        &self,
        img_bytes: Vec<u8>,
    ) -> Result<InferenceOutcome, InferenceError> {
        let sessions = Arc::clone(&self.sessions);
        let prompt_ids = self.build_affidavit_prompt_ids();

        // Try the original image first; only lean on Otsu enhancement as a fallback
        // when the original result looks weak or unreadable.
        tokio::task::spawn_blocking(move || {
            let original = run_inference_sync(&sessions, &prompt_ids, &img_bytes);

            match &original {
                Ok(outcome)
                    if affidavit_true_count(outcome) >= 5
                        && !affidavit_reason_looks_unreadable(&outcome.reason) =>
                {
                    info!(
                        "[screening] affidavit fallback skipped: original_true={} unreadable=false label='{}' confidence={:.2}",
                        affidavit_true_count(outcome),
                        outcome.label,
                        outcome.confidence,
                    );
                    Ok(outcome.clone())
                }
                Ok(outcome) => {
                    let original_true = affidavit_true_count(outcome);
                    let original_unreadable = affidavit_reason_looks_unreadable(&outcome.reason);
                    info!(
                        "[screening] affidavit fallback triggered: original_true={} unreadable={} label='{}' confidence={:.2} observed='{}'",
                        original_true,
                        original_unreadable,
                        outcome.label,
                        outcome.confidence,
                        trunc(&outcome.observed, 120),
                    );

                    let enhanced_bytes = enhance_for_text_ocr(&img_bytes)?;
                    let enhanced = run_inference_sync(&sessions, &prompt_ids, &enhanced_bytes)?;

                    Ok(choose_affidavit_outcome(outcome.clone(), enhanced))
                }
                Err(err) => {
                    info!(
                        "[screening] affidavit fallback triggered: original inference failed; using Otsu-enhanced retry ({})",
                        err
                    );
                    let enhanced_bytes = enhance_for_text_ocr(&img_bytes)?;
                    run_inference_sync(&sessions, &prompt_ids, &enhanced_bytes)
                }
            }
        })
        .await
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
    }
}

// ── Synchronous inference pipeline ───────────────────────────────────────────

fn run_inference_sync(
    sess: &InferenceSessions,
    prompt_ids: &[i64],
    img_bytes: &[u8],
) -> Result<InferenceOutcome, InferenceError> {
    // 1. Preprocess image → patch tensors.
    let (pixel_values, pixel_position_ids) = preprocess_image(img_bytes)?;

    // 2. Vision encoder → image feature vectors.
    let image_features = run_vision_encoder(sess, pixel_values, pixel_position_ids)?;

    // 3. Embed the full prompt.
    let (mut inputs_embeds, per_layer_inputs) = run_embed(sess, prompt_ids)?;

    // 4. Inject image features at IMAGE_TOKEN_ID positions.
    inject_image_features(&mut inputs_embeds, &image_features, prompt_ids)?;

    // 5. Prefill: one decoder pass over the whole prompt.
    let seq_len = prompt_ids.len();
    let attn_mask = Array::from_elem((1usize, seq_len), 1i64).into_dyn();
    let pos_ids = Array2::from_shape_vec((1, seq_len), (0..seq_len as i64).collect())
        .map_err(|e| InferenceError::Preprocess(e.to_string()))?
        .into_dyn();

    let empty_kv = init_empty_kv_cache();
    let (logits, mut kv_cache) = run_decoder(
        sess,
        inputs_embeds,
        attn_mask,
        pos_ids,
        per_layer_inputs,
        &empty_kv,
        1,
    )?;

    let first_tok = argmax_last_logit(&logits)?;
    info!(
        "[screening] prompt_len={} first_tok={} is_eos={}",
        seq_len,
        first_tok,
        is_eos(first_tok)
    );
    let mut generated = vec![first_tok];
    let mut past_len = seq_len; // tokens in KV cache so far

    // 6. Autoregressive decode loop.
    for _ in 1..MAX_GEN_TOKENS {
        let last_tok = *generated.last().unwrap();
        if is_eos(last_tok) {
            break;
        }

        let (tok_embed, tok_ple) = run_embed(sess, &[last_tok])?;
        let am = Array::from_elem((1usize, past_len + 1), 1i64).into_dyn();
        let pid = Array2::from_shape_vec((1usize, 1usize), vec![past_len as i64])
            .map_err(|e| InferenceError::Preprocess(e.to_string()))?
            .into_dyn();

        let (next_logits, new_kv) = run_decoder(sess, tok_embed, am, pid, tok_ple, &kv_cache, 1)?;
        kv_cache = new_kv;
        past_len += 1;
        generated.push(argmax_last_logit(&next_logits)?);
    }

    // 7. Decode ids → text.
    let gen_u32: Vec<u32> = generated
        .iter()
        .filter(|&&id| !is_eos(id))
        .map(|&id| id as u32)
        .collect();
    let text = sess
        .tokenizer
        .decode(&gen_u32, true)
        .map_err(|e| InferenceError::OutputParse(e.to_string()))?;

    // Diagnostic: log raw model output so we can see what the model actually generated.
    info!(
        "[screening] raw model output ({} tokens): {}",
        gen_u32.len(),
        trunc(&text, 500)
    );

    parse_outcome(&text).map(guard_label)
}

// ── Image preprocessing ───────────────────────────────────────────────────────

/// Maximum width/height (in pixels) accepted from a submitted image, checked from the
/// file's header before the full pixel decode — see [`decode_image_bounded`]. Same sizing
/// rationale as the `/idp_verify` QR guard: generous enough for any real phone camera
/// photo, while rejecting a small file that lies about its dimensions to force a huge
/// in-memory allocation (a decompression bomb).
const MAX_DECODE_IMAGE_DIMENSION: u32 = 12_000;

/// Decodes an uploaded image, first rejecting anything whose declared dimensions exceed
/// [`MAX_DECODE_IMAGE_DIMENSION`] — without that check, a tiny file can claim an enormous
/// width/height and force the decoder to allocate an unbounded amount of memory.
/// `context` is folded into the error message so callers keep their existing, distinct
/// error wording (e.g. "enhance decode", "seal detect decode").
fn decode_image_bounded(
    bytes: &[u8],
    context: &str,
) -> Result<image::DynamicImage, InferenceError> {
    let (width, height) = image::io::Reader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| InferenceError::Preprocess(format!("{context}: {e}")))?
        .into_dimensions()
        .map_err(|e| InferenceError::Preprocess(format!("{context}: {e}")))?;
    if width > MAX_DECODE_IMAGE_DIMENSION || height > MAX_DECODE_IMAGE_DIMENSION {
        return Err(InferenceError::Preprocess(format!(
            "{context}: image dimensions {width}x{height} exceed the {MAX_DECODE_IMAGE_DIMENSION}px limit"
        )));
    }
    image::load_from_memory(bytes)
        .map_err(|e| InferenceError::Preprocess(format!("{context}: {e}")))
}

fn preprocess_image(bytes: &[u8]) -> Result<(Array3<f32>, Array3<i64>), InferenceError> {
    let img = decode_image_bounded(bytes, "decode")?
        .resize_exact(IMG_W, IMG_H, image::imageops::FilterType::Lanczos3)
        .to_rgb8();

    let mut pv = Array3::<f32>::zeros((1, NP, PATCH as usize * PATCH as usize * 3));
    let mut pid = Array3::<i64>::zeros((1, NP, 2));

    for py in 0..PY {
        for px in 0..PX {
            let idx = py * PX + px;
            let x0 = (px * PATCH as usize) as u32;
            let y0 = (py * PATCH as usize) as u32;
            let mut flat = 0usize;
            // HWC order: for each pixel left-to-right top-to-bottom, write R then G then B.
            // This matches the Gemma4 ONNX vision encoder's expected patch layout.
            for dy in 0..PATCH {
                for dx in 0..PATCH {
                    let p = img.get_pixel(x0 + dx, y0 + dy);
                    for c in 0u8..3 {
                        pv[[0, idx, flat]] = p[c as usize] as f32 / 255.0;
                        flat += 1;
                    }
                }
            }
            pid[[0, idx, 0]] = py as i64;
            pid[[0, idx, 1]] = px as i64;
        }
    }
    Ok((pv, pid))
}

// ── Dry-seal image enhancement ───────────────────────────────────────────────

/// Enhance image bytes to make embossed/raised impressions (notarial dry seals) visible to
/// the vision model.
///
/// Pipeline (all in-memory — the S3 object is never modified):
///   1. **Grayscale** — colour carries no useful signal for a colourless embossed impression.
///   2. **3×3 emboss convolution** (NE-lighting kernel + bias 128) — converts surface relief
///      depth to brightness contrast; the raised circular die of the seal becomes a light/dark
///      edge pair against the neutral grey paper background.
///   3. **Contrast stretch** (min-max normalisation) — expands the faint seal signal to the
///      full 0–255 range so it survives the vision encoder's 16×16 patch quantisation.
///   4. **Gamma correction** (γ = 0.40) — darkens midtones, pulling the shadow grooves
///      carved by the die into the visually salient range.
///   5. **Luma → RGB8 + PNG encode** — the vision encoder expects 3-channel input.
pub(crate) fn enhance_for_dry_seal(bytes: &[u8]) -> Result<Vec<u8>, InferenceError> {
    let gray = decode_image_bounded(bytes, "enhance decode")?.to_luma8();
    let (w, h) = gray.dimensions();
    let mut embossed: Vec<i32> = Vec::with_capacity((w * h) as usize);

    // NE-lighting emboss kernel (row-major [dy][dx]):
    //   [[-2, -1,  0],
    //    [-1,  0,  1],
    //    [ 0,  1,  2]]
    // Bias = 128 centres the output on neutral grey so flat areas stay grey.
    const K: [[i32; 3]; 3] = [[-2, -1, 0], [-1, 0, 1], [0, 1, 2]];
    for y in 0..h {
        for x in 0..w {
            let mut acc: i32 = 128;
            for ky in 0u32..3 {
                for kx in 0u32..3 {
                    let sy = y as i32 + ky as i32 - 1;
                    let sx = x as i32 + kx as i32 - 1;
                    let luma = if sy >= 0 && sy < h as i32 && sx >= 0 && sx < w as i32 {
                        gray.get_pixel(sx as u32, sy as u32)[0] as i32
                    } else {
                        128 // clamp border pixels to neutral grey
                    };
                    acc += K[ky as usize][kx as usize] * luma;
                }
            }
            embossed.push(acc);
        }
    }

    // Contrast stretch: map [min, max] → [0, 255].
    let min_v = *embossed.iter().min().unwrap_or(&0);
    let max_v = *embossed.iter().max().unwrap_or(&255);
    let range = (max_v - min_v).max(1) as f32;

    // γ < 1 brightens the shadow grooves carved by the die.
    const GAMMA: f32 = 0.40;
    let mut out = image::GrayImage::new(w, h);
    for (i, &v) in embossed.iter().enumerate() {
        let normalised = (v - min_v) as f32 / range; // 0.0..=1.0
        let gamma_applied = normalised.powf(GAMMA); // boost shadows
        let px_val = (gamma_applied * 255.0).clamp(0.0, 255.0) as u8;
        let px = (i as u32) % w;
        let py = (i as u32) / w;
        out.put_pixel(px, py, image::Luma([px_val]));
    }

    // Expand luma to RGB8 (vision encoder expects 3 channels) and encode as PNG.
    let rgb = image::DynamicImage::ImageLuma8(out).to_rgb8();
    let mut buf = std::io::Cursor::new(Vec::<u8>::new());
    image::DynamicImage::ImageRgb8(rgb)
        .write_to(&mut buf, image::ImageOutputFormat::Png)
        .map_err(|e| InferenceError::Preprocess(format!("enhance encode: {e}")))?;

    Ok(buf.into_inner())
}

pub(crate) fn detect_notary_seal_in_embossed(
    bytes: &[u8],
) -> Result<SealDetectionResult, InferenceError> {
    let gray = decode_image_bounded(bytes, "seal detect decode")?.to_luma8();
    let (w, h) = gray.dimensions();

    if w < 120 || h < 120 {
        return Ok(SealDetectionResult {
            status: SealDetectionStatus::NotDetected,
            confidence: 0.0,
            reason: format!("image too small for seal detection: {}x{}", w, h),
        });
    }

    let roi_x0 = 0u32;
    let roi_x1 = ((w as f32) * 0.60) as u32;
    let roi_y0 = ((h as f32) * 0.52) as u32;
    let roi_y1 = h;
    let roi_w = roi_x1.saturating_sub(roi_x0);
    let roi_h = roi_y1.saturating_sub(roi_y0);
    let min_dim = roi_w.min(roi_h);

    if min_dim < 80 {
        return Ok(SealDetectionResult {
            status: SealDetectionStatus::NotDetected,
            confidence: 0.0,
            reason: format!(
                "lower-left ROI too small for seal detection: {}x{}",
                roi_w, roi_h
            ),
        });
    }

    let min_radius = ((min_dim as f32) * 0.06).round() as u32;
    let min_radius = min_radius.clamp(18, 40);
    let max_radius = ((min_dim as f32) * 0.18).round() as u32;
    let max_radius = max_radius.clamp(min_radius + 8, 120);
    let center_step = (((min_dim as f32) * 0.05).round() as u32).clamp(12, 24) as usize;
    let radius_step = 8usize;
    let samples = 24usize;

    let sample_luma = |x: i32, y: i32| -> f64 {
        let px = x.clamp(0, (w - 1) as i32) as u32;
        let py = y.clamp(0, (h - 1) as i32) as u32;
        gray.get_pixel(px, py)[0] as f64
    };

    let mut best_score = 0.0f64;
    let mut best_center = (0u32, 0u32);
    let mut best_radius = 0u32;

    for cy in ((roi_y0 + max_radius)..(roi_y1.saturating_sub(max_radius))).step_by(center_step) {
        for cx in ((roi_x0 + max_radius)..(roi_x1.saturating_sub(max_radius))).step_by(center_step)
        {
            for radius in (min_radius..=max_radius).step_by(radius_step) {
                let mut ring_sum = 0.0f64;
                let mut ring_sq_sum = 0.0f64;
                let mut inner_sum = 0.0f64;
                let mut outer_sum = 0.0f64;

                for idx in 0..samples {
                    let theta = (idx as f64) * std::f64::consts::TAU / (samples as f64);
                    let cos_t = theta.cos();
                    let sin_t = theta.sin();

                    let ring_x = (cx as f64 + (radius as f64) * cos_t).round() as i32;
                    let ring_y = (cy as f64 + (radius as f64) * sin_t).round() as i32;
                    let inner_x = (cx as f64 + (radius as f64 * 0.65) * cos_t).round() as i32;
                    let inner_y = (cy as f64 + (radius as f64 * 0.65) * sin_t).round() as i32;
                    let outer_x = (cx as f64 + (radius as f64 * 1.25) * cos_t).round() as i32;
                    let outer_y = (cy as f64 + (radius as f64 * 1.25) * sin_t).round() as i32;

                    let ring_val = sample_luma(ring_x, ring_y);
                    ring_sum += ring_val;
                    ring_sq_sum += ring_val * ring_val;
                    inner_sum += sample_luma(inner_x, inner_y);
                    outer_sum += sample_luma(outer_x, outer_y);
                }

                let ring_mean = ring_sum / samples as f64;
                let inner_mean = inner_sum / samples as f64;
                let outer_mean = outer_sum / samples as f64;
                let ring_var = (ring_sq_sum / samples as f64) - ring_mean.powi(2);
                let ring_std = ring_var.max(0.0).sqrt();
                let contrast =
                    ((ring_mean - inner_mean).abs() + (ring_mean - outer_mean).abs()) / 2.0;
                let score = contrast + (ring_std * 0.5);

                if score > best_score {
                    best_score = score;
                    best_center = (cx, cy);
                    best_radius = radius;
                }
            }
        }
    }

    let confidence = (best_score / 40.0).clamp(0.0, 1.0);
    let status = if best_score >= 24.0 {
        SealDetectionStatus::Detected
    } else if best_score >= 16.0 {
        SealDetectionStatus::Uncertain
    } else {
        SealDetectionStatus::NotDetected
    };

    Ok(SealDetectionResult {
        status,
        confidence,
        reason: format!(
            "lower-left ROI best seal score={:.2} center=({}, {}) radius={}",
            best_score, best_center.0, best_center.1, best_radius
        ),
    })
}

// ── Text-OCR enhancement (photographed documents) ────────────────────────────

/// Enhance a photographed document image to maximise text legibility for the vision model.
///
/// At 480×672 pixels, body text on an A4 page is only ~8 pixels tall — the minimum
/// needed for the quantised 2B model to recognise individual characters. Otsu
/// binarisation converts the document to crisp black-on-white:
///   1. Grayscale — luminance only; colour carries no structural information.
///   2. Otsu threshold — optimal global threshold (maximises between-class variance);
///      robust to uneven phone-camera lighting because it is derived from the histogram.
///   3. Binary → RGB8 — vision encoder expects 3-channel input.
///
/// Applied to affidavit images only; cert-of-indigency screening is unaffected.
pub(crate) fn enhance_for_text_ocr(bytes: &[u8]) -> Result<Vec<u8>, InferenceError> {
    let gray = decode_image_bounded(bytes, "text enhance decode")?.to_luma8();
    let (w, h) = gray.dimensions();
    let total = (w * h) as usize;

    // Build luminance histogram.
    let mut hist = [0usize; 256];
    for p in gray.pixels() {
        hist[p[0] as usize] += 1;
    }

    // Otsu's method: find the threshold that maximises between-class variance.
    let sum_total: f64 = hist
        .iter()
        .enumerate()
        .map(|(i, &c)| i as f64 * c as f64)
        .sum();
    let mut w0 = 0usize;
    let mut sum0 = 0.0f64;
    let mut best_t = 128u8;
    let mut best_v = 0.0f64;
    for t in 0usize..256 {
        w0 += hist[t];
        let w1 = total - w0;
        if w0 == 0 || w1 == 0 {
            continue;
        }
        sum0 += t as f64 * hist[t] as f64;
        let mu0 = sum0 / w0 as f64;
        let mu1 = (sum_total - sum0) / w1 as f64;
        let sigma = w0 as f64 * w1 as f64 * (mu0 - mu1).powi(2);
        if sigma > best_v {
            best_v = sigma;
            best_t = t as u8;
        }
    }
    info!(
        "[screening] text-ocr enhance: otsu_threshold={} size={}x{}",
        best_t, w, h
    );

    // Dark pixels (text / ink) → black; light pixels (paper) → white.
    let mut out = image::RgbImage::new(w, h);
    for (x, y, p) in gray.enumerate_pixels() {
        let v = if p[0] < best_t { 0u8 } else { 255u8 };
        out.put_pixel(x, y, image::Rgb([v, v, v]));
    }

    let mut buf = std::io::Cursor::new(Vec::<u8>::new());
    image::DynamicImage::ImageRgb8(out)
        .write_to(&mut buf, image::ImageOutputFormat::Png)
        .map_err(|e| InferenceError::Preprocess(format!("text enhance encode: {e}")))?;
    Ok(buf.into_inner())
}

// ── Vision encoder ────────────────────────────────────────────────────────────

fn run_vision_encoder(
    sess: &InferenceSessions,
    pixel_values: Array3<f32>,
    pixel_position_ids: Array3<i64>,
) -> Result<ArrayD<f32>, InferenceError> {
    let pv: DynValue = Tensor::<f32>::from_array(pixel_values)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .into_dyn();
    let pp: DynValue = Tensor::<i64>::from_array(pixel_position_ids)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .into_dyn();

    let inputs: Vec<(Cow<'static, str>, DynValue)> = vec![
        (Cow::Borrowed("pixel_values"), pv),
        (Cow::Borrowed("pixel_position_ids"), pp),
    ];

    let mut guard = sess.vision.lock().unwrap();
    let outputs = guard
        .run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;
    let feat = outputs["image_features"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned()
        .into_dyn();
    info!(
        "[screening] vision encoder image_features shape: {:?}",
        feat.shape()
    );
    Ok(feat)
}

// ── Token embedding ───────────────────────────────────────────────────────────

fn run_embed(
    sess: &InferenceSessions,
    ids: &[i64],
) -> Result<(ArrayD<f32>, ArrayD<f32>), InferenceError> {
    let seq = ids.len();
    let id_arr = Array2::<i64>::from_shape_vec((1, seq), ids.to_vec())
        .map_err(|e| InferenceError::Preprocess(e.to_string()))?;
    let id_val: DynValue = Tensor::<i64>::from_array(id_arr)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .into_dyn();

    let inputs: Vec<(Cow<'static, str>, DynValue)> = vec![(Cow::Borrowed("input_ids"), id_val)];

    let mut guard = sess.embed.lock().unwrap();
    let outputs = guard
        .run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;

    let embeds = outputs["inputs_embeds"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned()
        .into_dyn();
    let ple = outputs["per_layer_inputs"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned()
        .into_dyn();
    Ok((embeds, ple))
}

// ── Image feature injection ───────────────────────────────────────────────────

fn inject_image_features(
    inputs_embeds: &mut ArrayD<f32>,
    image_features: &ArrayD<f32>,
    prompt_ids: &[i64],
) -> Result<(), InferenceError> {
    let n_img = image_features.shape()[0];
    let mut feat = 0usize;
    for (i, &tok) in prompt_ids.iter().enumerate() {
        if tok == IMAGE_TOKEN_ID {
            if feat >= n_img {
                return Err(InferenceError::Preprocess(format!(
                    "more IMAGE_TOKEN_ID slots than image_features rows ({n_img})"
                )));
            }
            let src = image_features.slice(s![feat, ..]).to_owned();
            inputs_embeds.slice_mut(s![0usize, i, ..]).assign(&src);
            feat += 1;
        }
    }
    Ok(())
}

// ── KV cache ──────────────────────────────────────────────────────────────────

type KvCache = Vec<(ArrayD<f32>, ArrayD<f32>)>;

fn init_empty_kv_cache() -> KvCache {
    KV_HEAD_DIMS
        .iter()
        .map(|&d| {
            (
                Array::<f32, _>::zeros(IxDyn(&[1, 1, 0, d])),
                Array::<f32, _>::zeros(IxDyn(&[1, 1, 0, d])),
            )
        })
        .collect()
}

// ── Decoder ───────────────────────────────────────────────────────────────────

fn mk_f32(arr: ArrayD<f32>) -> Result<DynValue, InferenceError> {
    Tensor::<f32>::from_array(arr)
        .map_err(|e| InferenceError::OrtError(e.to_string()))
        .map(|t| t.into_dyn())
}

fn mk_i64(arr: ArrayD<i64>) -> Result<DynValue, InferenceError> {
    Tensor::<i64>::from_array(arr)
        .map_err(|e| InferenceError::OrtError(e.to_string()))
        .map(|t| t.into_dyn())
}

/// One decoder step. Returns `(logits [1, 1, vocab], updated KV cache)`.
fn run_decoder(
    sess: &InferenceSessions,
    inputs_embeds: ArrayD<f32>,
    attention_mask: ArrayD<i64>,
    position_ids: ArrayD<i64>,
    per_layer_inputs: ArrayD<f32>,
    kv_cache: &KvCache,
    num_logits_to_keep: i64,
) -> Result<(ArrayD<f32>, KvCache), InferenceError> {
    let nlk = Array::<i64, _>::from_elem(IxDyn(&[]), num_logits_to_keep);

    let mut inputs: Vec<(Cow<'static, str>, DynValue)> = Vec::with_capacity(5 + NUM_LAYERS * 2);
    inputs.push((Cow::Borrowed("inputs_embeds"), mk_f32(inputs_embeds)?));
    inputs.push((Cow::Borrowed("attention_mask"), mk_i64(attention_mask)?));
    inputs.push((Cow::Borrowed("position_ids"), mk_i64(position_ids)?));
    inputs.push((Cow::Borrowed("per_layer_inputs"), mk_f32(per_layer_inputs)?));
    inputs.push((Cow::Borrowed("num_logits_to_keep"), mk_i64(nlk)?));

    for (layer, (k, v)) in kv_cache.iter().enumerate() {
        inputs.push((
            Cow::Owned(format!("past_key_values.{layer}.key")),
            mk_f32(k.clone())?,
        ));
        inputs.push((
            Cow::Owned(format!("past_key_values.{layer}.value")),
            mk_f32(v.clone())?,
        ));
    }

    let mut guard = sess.decoder.lock().unwrap();
    let outputs = guard
        .run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;

    let logits = outputs["logits"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned()
        .into_dyn();

    let mut new_kv: KvCache = Vec::with_capacity(NUM_LAYERS);
    for layer in 0..NUM_LAYERS {
        let k = outputs[format!("present.{layer}.key").as_str()]
            .try_extract_array::<f32>()
            .map_err(|e| InferenceError::OrtError(e.to_string()))?
            .to_owned()
            .into_dyn();
        let v = outputs[format!("present.{layer}.value").as_str()]
            .try_extract_array::<f32>()
            .map_err(|e| InferenceError::OrtError(e.to_string()))?
            .to_owned()
            .into_dyn();
        new_kv.push((k, v));
    }

    Ok((logits, new_kv))
}

// ── Sampling ──────────────────────────────────────────────────────────────────

fn argmax_last_logit(logits: &ArrayD<f32>) -> Result<i64, InferenceError> {
    let shape = logits.shape();
    if shape.len() != 3 {
        return Err(InferenceError::OrtError(format!(
            "unexpected logit rank {}",
            shape.len()
        )));
    }
    let last = shape[1] - 1;
    logits
        .slice(s![0usize, last, ..])
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(i, _)| i as i64)
        .ok_or_else(|| InferenceError::OrtError("empty logit row".into()))
}

fn is_eos(tok: i64) -> bool {
    EOS_TOKEN_IDS.contains(&tok)
}

// ── Post-processing guard ─────────────────────────────────────────────────────

/// If the model claims `certificate_of_indigency` but `observed` contains no
/// keywords that would appear on such a document, override the label.
/// This catches hallucinations where the model echoes instruction text instead
/// of reading the image (e.g., when shown a photo of a person).
fn guard_label(mut outcome: InferenceOutcome) -> InferenceOutcome {
    if outcome.label == "certificate_of_indigency" {
        let obs = outcome.observed.to_lowercase();
        let has_keyword =
            obs.contains("indigency") || obs.contains("mahirap") || obs.contains("sertipiko");
        if !has_keyword {
            info!(
                "[screening] label overridden → not_certificate_of_indigency \
                 (observed '{}' lacks target keywords)",
                outcome.observed
            );
            outcome.label = "not_certificate_of_indigency".to_string();
            outcome.confidence = 0.95;
            outcome.reason = format!(
                "Rule override: observed '{}' does not match Certificate of Indigency keywords",
                outcome.observed
            );
        }
    }
    outcome
}

fn affidavit_true_count(outcome: &InferenceOutcome) -> usize {
    AFFIDAVIT_FIELD_KEYS
        .iter()
        .filter(|&&key| {
            outcome
                .extra
                .get(key)
                .and_then(|value| value.as_bool())
                .unwrap_or(false)
        })
        .count()
}

fn affidavit_reason_looks_unreadable(reason: &str) -> bool {
    let lower = reason.to_lowercase();
    [
        "obscured",
        "illegible",
        "unreadable",
        "unclear",
        "blurry",
        "blurred",
        "fragmented",
        "cannot determine",
        "unable to determine",
        "impossible to determine",
        "cannot read",
        "not readable",
        "not legible",
        "low resolution",
        "insufficient detail",
        "lacking specific",
        "old scanned",
    ]
    .iter()
    .any(|term| lower.contains(term))
}

fn affidavit_text_has_placeholder_markers(text: &str) -> bool {
    let lower = text.to_lowercase();
    (lower.contains('[') && lower.contains(']'))
        || lower.contains("[name]")
        || lower.contains("[full name]")
        || lower.contains("[date]")
        || lower.contains("[address]")
        || lower.contains("[signature]")
}

fn affidavit_reason_looks_template(reason: &str) -> bool {
    let lower = reason.to_lowercase();
    [
        "template",
        "placeholder",
        "placeholders",
        "blank form",
        "blank template",
        "sample template",
        "sample affidavit",
        "unfilled",
        "not filled",
        "fill in",
        "partially completed form",
    ]
    .iter()
    .any(|term| lower.contains(term))
}

fn affidavit_reason_asserts_template(reason: &str) -> bool {
    let lower = reason.to_lowercase();

    let has_negated_template_phrase = [
        "rather than a blank template",
        "rather than blank template",
        "rather than a template",
        "not a blank template",
        "not blank template",
        "not a template",
    ]
    .iter()
    .any(|phrase| lower.contains(phrase));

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
        "unfilled",
        "not filled",
        "fill in",
        "placeholder",
    ]
    .iter()
    .any(|term| lower.contains(term))
}

fn affidavit_outcome_looks_template_hard(outcome: &InferenceOutcome) -> bool {
    affidavit_text_has_placeholder_markers(&outcome.observed)
        || affidavit_reason_asserts_template(&outcome.reason)
}

fn choose_affidavit_outcome(
    original: InferenceOutcome,
    enhanced: InferenceOutcome,
) -> InferenceOutcome {
    let original_true = affidavit_true_count(&original);
    let enhanced_true = affidavit_true_count(&enhanced);
    let original_unreadable = affidavit_reason_looks_unreadable(&original.reason);
    let enhanced_unreadable = affidavit_reason_looks_unreadable(&enhanced.reason);
    let original_template_soft = affidavit_reason_looks_template(&original.reason)
        || affidavit_text_has_placeholder_markers(&original.observed);
    let enhanced_template_soft = affidavit_reason_looks_template(&enhanced.reason)
        || affidavit_text_has_placeholder_markers(&enhanced.observed);
    let original_template_hard = affidavit_outcome_looks_template_hard(&original);
    let enhanced_template_hard = affidavit_outcome_looks_template_hard(&enhanced);

    info!(
        "[screening] affidavit choice: original_true={} enhanced_true={} original_unreadable={} enhanced_unreadable={} original_template_soft={} enhanced_template_soft={} original_template_hard={} enhanced_template_hard={}",
        original_true,
        enhanced_true,
        original_unreadable,
        enhanced_unreadable,
        original_template_soft,
        enhanced_template_soft,
        original_template_hard,
        enhanced_template_hard,
    );

    if enhanced_true > original_true {
        // Balanced policy guard 1: don't upgrade to enhanced when enhanced looks like
        // a clear template while original does not.
        if enhanced_template_hard && !original_template_hard {
            info!(
                "[screening] affidavit choice override: keeping original because enhanced has hard template markers"
            );
            return original;
        }

        // Balanced policy guard 2: if original strongly indicates template and enhanced still
        // uses template-like language, do not accept enhanced solely from higher true-count.
        if original_template_hard && enhanced_template_soft {
            info!(
                "[screening] affidavit choice override: keeping original due to template-signal disagreement (original hard-template, enhanced template-like)"
            );
            return original;
        }
    }

    if enhanced_true > original_true || (original_unreadable && !enhanced_unreadable) {
        enhanced
    } else {
        original
    }
}

// ── JSON parsing ──────────────────────────────────────────────────────────────

fn parse_outcome(text: &str) -> Result<InferenceOutcome, InferenceError> {
    let start = text.find('{').ok_or_else(|| {
        InferenceError::OutputParse(format!("no '{{' in model output: {}", trunc(text, 200)))
    })?;
    // Track brace nesting to find the matching '}' rather than using rfind('}'),
    // which grabs any stray brace the model appends after the JSON object.
    let mut depth = 0usize;
    let mut end = None;
    for (i, ch) in text[start..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    end = Some(start + i + 1);
                    break;
                }
            }
            _ => {}
        }
    }
    let end = end.ok_or_else(|| {
        InferenceError::OutputParse(format!(
            "unmatched '{{' in model output: {}",
            trunc(text, 200)
        ))
    })?;
    let raw = &text[start..end];
    // The model occasionally emits a stray `"` immediately after the last boolean value
    // (128-token EOS artifact), e.g. `"notary_registry":true"}`.
    // JSON booleans are bare keywords and can never legitimately be followed by `"`,
    // so strip any `true"` → `true` or `false"` → `false` before parsing.
    let cleaned: String = raw.replace("true\"", "true").replace("false\"", "false");
    serde_json::from_str::<InferenceOutcome>(&cleaned).map_err(|e| {
        InferenceError::OutputParse(format!("JSON parse error: {e} — raw: {}", trunc(raw, 200)))
    })
}

fn trunc(s: &str, max: usize) -> &str {
    s.char_indices().nth(max).map_or(s, |(i, _)| &s[..i])
}

#[cfg(test)]
mod decode_image_bounded_tests {
    use super::*;

    #[test]
    fn rejects_image_exceeding_dimension_limit() {
        // A 1px-tall image is cheap to actually allocate/encode in the test itself, but
        // still exceeds MAX_DECODE_IMAGE_DIMENSION on its width — enough to exercise the
        // guard without the test itself doing a large allocation.
        let oversized = image::RgbaImage::new(MAX_DECODE_IMAGE_DIMENSION + 1, 1);
        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(oversized)
            .write_to(
                &mut std::io::Cursor::new(&mut png_bytes),
                image::ImageOutputFormat::Png,
            )
            .expect("failed to encode test PNG");

        let err = decode_image_bounded(&png_bytes, "test")
            .expect_err("oversized image should be rejected");
        match err {
            InferenceError::Preprocess(msg) => assert!(
                msg.contains("exceed"),
                "expected a dimension-limit error, got: {msg}"
            ),
            other => panic!("expected InferenceError::Preprocess, got: {other:?}"),
        }
    }

    #[test]
    fn accepts_normally_sized_image() {
        let normal = image::RgbaImage::new(64, 64);
        let mut png_bytes = Vec::new();
        image::DynamicImage::ImageRgba8(normal)
            .write_to(
                &mut std::io::Cursor::new(&mut png_bytes),
                image::ImageOutputFormat::Png,
            )
            .expect("failed to encode test PNG");

        assert!(decode_image_bounded(&png_bytes, "test").is_ok());
    }
}
