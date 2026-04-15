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

use std::{borrow::Cow, path::Path, sync::{Arc, Mutex}};
use tracing::info;

use ndarray::{s, Array, Array2, Array3, ArrayD, IxDyn};
use ort::{
    session::{Session, builder::GraphOptimizationLevel},
    value::{DynValue, Tensor},
};
use serde::{Deserialize, Serialize};
use tokenizers::Tokenizer;

// ── Constants (all verified from model files and Python inspection) ───────────

const IMAGE_TOKEN_ID: i64   = 258_880;
const IMAGE_SEQ_LEN:  usize = 140;   // vision_encoder_q4.onnx actually outputs 140 rows (confirmed by runtime; processor_config.json value of 280 applies to the non-quantised HF model)
const BOS_TOKEN:      i64   = 2;
const EOS_TOKEN_IDS:  &[i64] = &[1, 106, 50];
const MAX_GEN_TOKENS: usize = 900;
const NUM_LAYERS:     usize = 15;

// KV head dimension per layer; layers 4, 9, 14 are 512; all others 256.
const KV_HEAD_DIMS: [usize; NUM_LAYERS] =
    [256, 256, 256, 256, 512, 256, 256, 256, 256, 512, 256, 256, 256, 256, 512];

// Image size that produces exactly 280 tokens after 3×3 pool stride-2.
const IMG_W: u32 = 480;
const IMG_H: u32 = 672;
const PATCH: u32 = 16;
const PX:    usize = (IMG_W / PATCH) as usize; // 30
const PY:    usize = (IMG_H / PATCH) as usize; // 42
const NP:    usize = PX * PY;                  // 1260

// Instruction placed after the 140 image tokens.
const INSTRUCTION: &str =
    "\nExamine this image.\n\n\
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

// Special-token id sequences (verified via Python tokenizer.json analysis):
//   <start_of_turn>user\n
const TURN_USER: &[i64] =
    &[236820, 3041, 236779, 1340, 236779, 887, 236813, 2364, 107];
//   <end_of_turn>\n<start_of_turn>model\n
const TURN_MODEL: &[i64] =
    &[236820, 643, 236779, 1340, 236779, 887, 236813, 107,
      236820, 3041, 236779, 1340, 236779, 887, 236813, 4368, 107];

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
            InferenceError::ModelLoad(s)   => write!(f, "model load: {s}"),
            InferenceError::Preprocess(s)  => write!(f, "preprocess: {s}"),
            InferenceError::ImageFetch(s)  => write!(f, "image fetch: {s}"),
            InferenceError::OrtError(s)    => write!(f, "ort: {s}"),
            InferenceError::OutputParse(s) => write!(f, "output parse: {s}"),
        }
    }
}

impl From<ort::Error> for InferenceError {
    fn from(e: ort::Error) -> Self { InferenceError::OrtError(e.to_string()) }
}

// ── Output type ───────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct InferenceOutcome {
    /// Raw text the model read from the document image (chain-of-thought extraction).
    #[serde(default)]
    pub observed:   String,
    pub label:      String,
    pub confidence: f64,
    pub reason:     String,
}

// ── Trait (worker-facing, allows test substitution) ───────────────────────────

pub trait InferenceClient: Send + Sync {
    fn classify_certificate(
        &self,
        presigned_url: &str,
    ) -> impl std::future::Future<Output = Result<InferenceOutcome, InferenceError>> + Send;
}

// ── Session holder ────────────────────────────────────────────────────────────

// Session::run() takes &mut self; wrap each in Mutex so they can be shared.
struct InferenceSessions {
    vision:    Mutex<Session>,
    embed:     Mutex<Session>,
    decoder:   Mutex<Session>,
    tokenizer: Tokenizer,
}

// ort::Session contains raw pointers but is documented as Send.
// Mutex<Session> is therefore Send+Sync.
unsafe impl Send for InferenceSessions {}
unsafe impl Sync for InferenceSessions {}

// ── Public client ─────────────────────────────────────────────────────────────

pub struct GemmaOnnxClient {
    sessions:        Arc<InferenceSessions>,
    instruction_ids: Vec<i64>, // pre-tokenized at load time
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
        let base     = model_dir.as_ref();
        let onnx_dir = base.join("onnx");

        let build = |name: &str| -> Result<Session, InferenceError> {
            let p = onnx_dir.join(name);
            Session::builder()
                .map_err(|e| InferenceError::ModelLoad(e.to_string()))?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| InferenceError::ModelLoad(e.to_string()))?
                .commit_from_file(&p)
                .map_err(|e| InferenceError::ModelLoad(format!("{}: {e}", p.display())))
        };

        let vision  = build("vision_encoder_q4.onnx")?;
        let embed   = build("embed_tokens_q4.onnx")?;
        let decoder = build("decoder_model_merged_q4.onnx")?;

        let tok_path  = base.join("tokenizer.json");
        let tokenizer = Tokenizer::from_file(&tok_path)
            .map_err(|e| InferenceError::ModelLoad(format!("{}: {e}", tok_path.display())))?;

        let enc = tokenizer.encode(INSTRUCTION, false)
            .map_err(|e| InferenceError::ModelLoad(e.to_string()))?;
        let instruction_ids: Vec<i64> = enc.get_ids().iter().map(|&id| id as i64).collect();

        Ok(Self {
            sessions: Arc::new(InferenceSessions {
                vision:  Mutex::new(vision),
                embed:   Mutex::new(embed),
                decoder: Mutex::new(decoder),
                tokenizer,
            }),
            instruction_ids,
        })
    }

    fn build_prompt_ids(&self) -> Vec<i64> {
        let mut ids = Vec::with_capacity(
            1 + TURN_USER.len() + IMAGE_SEQ_LEN + self.instruction_ids.len() + TURN_MODEL.len(),
        );
        ids.push(BOS_TOKEN);
        ids.extend_from_slice(TURN_USER);
        ids.extend(std::iter::repeat(IMAGE_TOKEN_ID).take(IMAGE_SEQ_LEN));
        ids.extend_from_slice(&self.instruction_ids);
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
            .bytes()
            .await
            .map_err(|e| InferenceError::ImageFetch(e.to_string()))?
            .to_vec();

        let sessions   = Arc::clone(&self.sessions);
        let prompt_ids = self.build_prompt_ids();

        // ONNX inference is CPU-bound; run on the blocking thread pool.
        tokio::task::spawn_blocking(move || {
            run_inference_sync(&sessions, &prompt_ids, &img_bytes)
        })
        .await
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
    }
}

// ── Synchronous inference pipeline ───────────────────────────────────────────

fn run_inference_sync(
    sess:       &InferenceSessions,
    prompt_ids: &[i64],
    img_bytes:  &[u8],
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
    let seq_len   = prompt_ids.len();
    let attn_mask = Array::from_elem((1usize, seq_len), 1i64).into_dyn();
    let pos_ids   = Array2::from_shape_vec((1, seq_len), (0..seq_len as i64).collect())
        .map_err(|e| InferenceError::Preprocess(e.to_string()))?
        .into_dyn();

    let empty_kv = init_empty_kv_cache();
    let (logits, mut kv_cache) =
        run_decoder(sess, inputs_embeds, attn_mask, pos_ids, per_layer_inputs, &empty_kv, 1)?;

    let first_tok = argmax_last_logit(&logits)?;
    let mut generated = vec![first_tok];
    let mut past_len  = seq_len; // tokens in KV cache so far

    // 6. Autoregressive decode loop.
    for _ in 1..MAX_GEN_TOKENS {
        let last_tok = *generated.last().unwrap();
        if is_eos(last_tok) { break; }

        let (tok_embed, tok_ple) = run_embed(sess, &[last_tok])?;
        let am  = Array::from_elem((1usize, past_len + 1), 1i64).into_dyn();
        let pid = Array2::from_shape_vec((1usize, 1usize), vec![past_len as i64])
            .map_err(|e| InferenceError::Preprocess(e.to_string()))?
            .into_dyn();

        let (next_logits, new_kv) =
            run_decoder(sess, tok_embed, am, pid, tok_ple, &kv_cache, 1)?;
        kv_cache = new_kv;
        past_len += 1;
        generated.push(argmax_last_logit(&next_logits)?);
    }

    // 7. Decode ids → text.
    let gen_u32: Vec<u32> = generated.iter()
        .filter(|&&id| !is_eos(id))
        .map(|&id| id as u32)
        .collect();
    let text = sess.tokenizer.decode(&gen_u32, true)
        .map_err(|e| InferenceError::OutputParse(e.to_string()))?;

    // Diagnostic: log raw model output so we can see what the model actually generated.
    info!("[screening] raw model output ({} tokens): {}", gen_u32.len(), trunc(&text, 500));

    parse_outcome(&text).map(guard_label)
}

// ── Image preprocessing ───────────────────────────────────────────────────────

fn preprocess_image(bytes: &[u8]) -> Result<(Array3<f32>, Array3<i64>), InferenceError> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| InferenceError::Preprocess(format!("decode: {e}")))?
        .resize_exact(IMG_W, IMG_H, image::imageops::FilterType::Lanczos3)
        .to_rgb8();

    let mut pv  = Array3::<f32>::zeros((1, NP, PATCH as usize * PATCH as usize * 3));
    let mut pid = Array3::<i64>::zeros((1, NP, 2));

    for py in 0..PY {
        for px in 0..PX {
            let idx = py * PX + px;
            let x0  = (px * PATCH as usize) as u32;
            let y0  = (py * PATCH as usize) as u32;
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

// ── Vision encoder ────────────────────────────────────────────────────────────

fn run_vision_encoder(
    sess: &InferenceSessions,
    pixel_values: Array3<f32>,
    pixel_position_ids: Array3<i64>,
) -> Result<ArrayD<f32>, InferenceError> {
    let pv: DynValue = Tensor::<f32>::from_array(pixel_values)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?.into_dyn();
    let pp: DynValue = Tensor::<i64>::from_array(pixel_position_ids)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?.into_dyn();

    let inputs: Vec<(Cow<'static, str>, DynValue)> = vec![
        (Cow::Borrowed("pixel_values"),       pv),
        (Cow::Borrowed("pixel_position_ids"), pp),
    ];

    let mut guard   = sess.vision.lock().unwrap();
    let outputs     = guard.run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;
    let feat = outputs["image_features"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned()
        .into_dyn();
    info!("[screening] vision encoder image_features shape: {:?}", feat.shape());
    Ok(feat)
}

// ── Token embedding ───────────────────────────────────────────────────────────

fn run_embed(
    sess: &InferenceSessions,
    ids:  &[i64],
) -> Result<(ArrayD<f32>, ArrayD<f32>), InferenceError> {
    let seq    = ids.len();
    let id_arr = Array2::<i64>::from_shape_vec((1, seq), ids.to_vec())
        .map_err(|e| InferenceError::Preprocess(e.to_string()))?;
    let id_val: DynValue = Tensor::<i64>::from_array(id_arr)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?.into_dyn();

    let inputs: Vec<(Cow<'static, str>, DynValue)> =
        vec![(Cow::Borrowed("input_ids"), id_val)];

    let mut guard = sess.embed.lock().unwrap();
    let outputs   = guard.run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;

    let embeds = outputs["inputs_embeds"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned().into_dyn();
    let ple = outputs["per_layer_inputs"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned().into_dyn();
    Ok((embeds, ple))
}

// ── Image feature injection ───────────────────────────────────────────────────

fn inject_image_features(
    inputs_embeds:  &mut ArrayD<f32>,
    image_features: &ArrayD<f32>,
    prompt_ids:     &[i64],
) -> Result<(), InferenceError> {
    let n_img = image_features.shape()[0];
    let mut feat = 0usize;
    for (i, &tok) in prompt_ids.iter().enumerate() {
        if tok == IMAGE_TOKEN_ID {
            if feat >= n_img {
                return Err(InferenceError::Preprocess(
                    format!("more IMAGE_TOKEN_ID slots than image_features rows ({n_img})"),
                ));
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
    KV_HEAD_DIMS.iter().map(|&d| (
        Array::<f32, _>::zeros(IxDyn(&[1, 1, 0, d])),
        Array::<f32, _>::zeros(IxDyn(&[1, 1, 0, d])),
    )).collect()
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
    sess:             &InferenceSessions,
    inputs_embeds:    ArrayD<f32>,
    attention_mask:   ArrayD<i64>,
    position_ids:     ArrayD<i64>,
    per_layer_inputs: ArrayD<f32>,
    kv_cache:         &KvCache,
    num_logits_to_keep: i64,
) -> Result<(ArrayD<f32>, KvCache), InferenceError> {
    let nlk = Array::<i64, _>::from_elem(IxDyn(&[]), num_logits_to_keep);

    let mut inputs: Vec<(Cow<'static, str>, DynValue)> = Vec::with_capacity(5 + NUM_LAYERS * 2);
    inputs.push((Cow::Borrowed("inputs_embeds"),      mk_f32(inputs_embeds)?));
    inputs.push((Cow::Borrowed("attention_mask"),     mk_i64(attention_mask)?));
    inputs.push((Cow::Borrowed("position_ids"),       mk_i64(position_ids)?));
    inputs.push((Cow::Borrowed("per_layer_inputs"),   mk_f32(per_layer_inputs)?));
    inputs.push((Cow::Borrowed("num_logits_to_keep"), mk_i64(nlk)?));

    for (layer, (k, v)) in kv_cache.iter().enumerate() {
        inputs.push((Cow::Owned(format!("past_key_values.{layer}.key")),   mk_f32(k.clone())?));
        inputs.push((Cow::Owned(format!("past_key_values.{layer}.value")), mk_f32(v.clone())?));
    }

    let mut guard   = sess.decoder.lock().unwrap();
    let outputs     = guard.run(inputs)
        .map_err(|e| InferenceError::OrtError(e.to_string()))?;

    let logits = outputs["logits"]
        .try_extract_array::<f32>()
        .map_err(|e| InferenceError::OrtError(e.to_string()))?
        .to_owned().into_dyn();

    let mut new_kv: KvCache = Vec::with_capacity(NUM_LAYERS);
    for layer in 0..NUM_LAYERS {
        let k = outputs[format!("present.{layer}.key").as_str()]
            .try_extract_array::<f32>()
            .map_err(|e| InferenceError::OrtError(e.to_string()))?
            .to_owned().into_dyn();
        let v = outputs[format!("present.{layer}.value").as_str()]
            .try_extract_array::<f32>()
            .map_err(|e| InferenceError::OrtError(e.to_string()))?
            .to_owned().into_dyn();
        new_kv.push((k, v));
    }

    Ok((logits, new_kv))
}

// ── Sampling ──────────────────────────────────────────────────────────────────

fn argmax_last_logit(logits: &ArrayD<f32>) -> Result<i64, InferenceError> {
    let shape = logits.shape();
    if shape.len() != 3 {
        return Err(InferenceError::OrtError(
            format!("unexpected logit rank {}", shape.len()),
        ));
    }
    let last = shape[1] - 1;
    logits.slice(s![0usize, last, ..])
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(i, _)| i as i64)
        .ok_or_else(|| InferenceError::OrtError("empty logit row".into()))
}

fn is_eos(tok: i64) -> bool { EOS_TOKEN_IDS.contains(&tok) }

// ── Post-processing guard ─────────────────────────────────────────────────────

/// If the model claims `certificate_of_indigency` but `observed` contains no
/// keywords that would appear on such a document, override the label.
/// This catches hallucinations where the model echoes instruction text instead
/// of reading the image (e.g., when shown a photo of a person).
fn guard_label(mut outcome: InferenceOutcome) -> InferenceOutcome {
    if outcome.label == "certificate_of_indigency" {
        let obs = outcome.observed.to_lowercase();
        let has_keyword = obs.contains("indigency")
            || obs.contains("mahirap")
            || obs.contains("sertipiko");
        if !has_keyword {
            info!(
                "[screening] label overridden → not_certificate_of_indigency \
                 (observed '{}' lacks target keywords)",
                outcome.observed
            );
            outcome.label      = "not_certificate_of_indigency".to_string();
            outcome.confidence = 0.95;
            outcome.reason     = format!(
                "Rule override: observed '{}' does not match Certificate of Indigency keywords",
                outcome.observed
            );
        }
    }
    outcome
}

// ── JSON parsing ──────────────────────────────────────────────────────────────

fn parse_outcome(text: &str) -> Result<InferenceOutcome, InferenceError> {
    let start = text.find('{').ok_or_else(|| {
        InferenceError::OutputParse(format!("no '{{' in model output: {}", trunc(text, 200)))
    })?;
    let end = text[start..].rfind('}').ok_or_else(|| {
        InferenceError::OutputParse(format!("no '}}' in model output: {}", trunc(text, 200)))
    })? + start + 1;
    let raw = &text[start..end];
    serde_json::from_str::<InferenceOutcome>(raw).map_err(|e| {
        InferenceError::OutputParse(format!("JSON parse error: {e} — raw: {}", trunc(raw, 200)))
    })
}

fn trunc(s: &str, max: usize) -> &str {
    s.char_indices().nth(max).map_or(s, |(i, _)| &s[..i])
}
