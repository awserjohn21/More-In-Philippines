//! Prepares the search vectors for this app's code, so a phone that downloads the code does not
//! have to spend about six minutes working them out itself. If the file is wrong the phone
//! quietly computes its own, which is slow but gives the right answers, so a mistake here shows
//! up as a long wait on the phone after the weekly sync rather than as a visible error.
//!
//! This runs in the CI chunk-sync job, after the code is cut. Everything here is a copy of how
//! MoreInLaw - Offline's `rag_source` (`semantic.rs`, `index.rs`, `hash.rs`, `rag_parameters.rs`) turns
//! code into vectors and writes them down; each copy must stay equal to its original, or the
//! phone will reject the file.

use std::path::Path;

use fastembed::{EmbeddingModel, TextEmbedding, TextInitOptions};
use turbovec::TurboQuantIndex;

use crate::Chunk;

pub const EMBEDDING_DIMENSIONS: usize = 384;
pub const QUANTIZATION_BITS: usize = 4;
const EMBED_BATCH: usize = 32;
/// VD's `semantic.rs::CACHE_VERSION`; a phone with a different one rejects the file.
const CACHE_VERSION: u32 = 3;
const CACHE_MAGIC: &[u8; 4] = b"VDCC";
const CACHE_HEADER_BYTES: usize = 4 + 4 + 8 + 4 + 4 + 4 + 8;
const UI_PREFIX: &str = "ui/";

/// VD's `hash.rs::hash`.
pub fn hash(text: &str) -> i64 {
    let mut hash: i64 = 5431;
    for byte in text.bytes() {
        hash = (hash << 5)
            .wrapping_add(hash)
            .wrapping_mul(847209285431)
            .wrapping_add(byte as i64);
    }
    hash ^= (hash as u64 >> 33) as i64;
    hash.wrapping_mul(847209285431)
}

/// The chunks of a chunk file, in file order (a slot in the vectors is a position here).
pub fn parse(json: &str) -> Result<Vec<Chunk>, String> {
    let values: Vec<serde_json::Value> = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let chunks: Vec<Chunk> = values
        .iter()
        .map(|v| {
            Some(Chunk {
                file: v.get("file")?.as_str()?.to_string(),
                chunk: v.get("chunk")?.as_u64()? as usize,
                start_line: v.get("startLine")?.as_u64()? as usize,
                content: v.get("content")?.as_str()?.to_string(),
            })
        })
        .collect::<Option<_>>()
        .ok_or("a chunk is missing file, chunk, startLine or content")?;
    if chunks.is_empty() {
        return Err("the chunk file holds no chunks".into());
    }
    Ok(chunks)
}

/// VD's `index.rs::summary_lines`.
fn summary_lines(chunk: &Chunk) -> usize {
    let lines: Vec<&str> = chunk.content.lines().collect();
    let frontend_summary = chunk.file.starts_with(UI_PREFIX) && chunk.start_line == 1;
    let summary = lines
        .iter()
        .take_while(|line| {
            let line = line.trim_start();
            line.starts_with("//!")
                || line.is_empty()
                || (frontend_summary && line.starts_with("//"))
        })
        .count();
    if summary == lines.len() {
        0
    } else {
        summary
    }
}

/// VD's `index.rs::indexed_text`: what a chunk is embedded as.
pub fn indexed_text(chunk: &Chunk) -> String {
    let skip = summary_lines(chunk);
    let code: Vec<&str> = chunk.content.lines().skip(skip).collect();
    format!(
        "// {} (chunk {}, from line {})\n{}",
        chunk.file,
        chunk.chunk,
        chunk.start_line + skip,
        code.join("\n")
    )
}

fn embedded_fingerprint(chunks: &[Chunk]) -> i64 {
    hash(
        &chunks
            .iter()
            .map(indexed_text)
            .collect::<Vec<_>>()
            .join("\0"),
    )
}

/// The file's header, then the index's own bytes. `json` is the chunk file's exact text: the
/// phone hashes what it downloaded, so a re-serialised copy would never match.
pub fn encode(index: &TurboQuantIndex, json: &str, chunks: &[Chunk]) -> Vec<u8> {
    let payload = index.to_bytes();
    let mut bytes = Vec::with_capacity(CACHE_HEADER_BYTES + payload.len());
    bytes.extend_from_slice(CACHE_MAGIC);
    bytes.extend_from_slice(&CACHE_VERSION.to_le_bytes());
    bytes.extend_from_slice(&hash(json).to_le_bytes());
    bytes.extend_from_slice(&(index.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&(EMBEDDING_DIMENSIONS as u32).to_le_bytes());
    bytes.extend_from_slice(&(QUANTIZATION_BITS as u32).to_le_bytes());
    bytes.extend_from_slice(&embedded_fingerprint(chunks).to_le_bytes());
    bytes.extend_from_slice(&payload);
    bytes
}

/// VD's `semantic.rs::decode_cache`: the index if the phone would accept this file for `json`.
pub fn decode(bytes: &[u8], json: &str, chunks: &[Chunk]) -> Option<TurboQuantIndex> {
    let mut cursor = 0usize;
    let mut take = |n: usize| -> Option<&[u8]> {
        let slice = bytes.get(cursor..cursor + n)?;
        cursor += n;
        Some(slice)
    };
    if take(4)? != CACHE_MAGIC {
        return None;
    }
    let version = u32::from_le_bytes(take(4)?.try_into().ok()?);
    let fingerprint = i64::from_le_bytes(take(8)?.try_into().ok()?);
    let count = u32::from_le_bytes(take(4)?.try_into().ok()?) as usize;
    let dim = u32::from_le_bytes(take(4)?.try_into().ok()?) as usize;
    let bits = u32::from_le_bytes(take(4)?.try_into().ok()?) as usize;
    let embedded = i64::from_le_bytes(take(8)?.try_into().ok()?);
    if version != CACHE_VERSION
        || fingerprint != hash(json)
        || count != chunks.len()
        || dim != EMBEDDING_DIMENSIONS
        || bits != QUANTIZATION_BITS
        || embedded != embedded_fingerprint(chunks)
    {
        return None;
    }
    let index = TurboQuantIndex::from_bytes(bytes.get(CACHE_HEADER_BYTES..)?).ok()?;
    (index.len() == chunks.len()).then_some(index)
}

fn normalize(vector: &mut [f32]) {
    let norm: f32 = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
    if norm > 0.0 {
        for value in vector.iter_mut() {
            *value /= norm;
        }
    }
}

/// Embeds every chunk in file order. VD's chunk embedding in `semantic.rs`, with the model load
/// from `load_embedder` and no progress bookkeeping.
pub fn embed_chunks(chunks: &[Chunk], model_cache: &Path) -> Result<TurboQuantIndex, String> {
    let options = TextInitOptions::new(EmbeddingModel::AllMiniLML6V2)
        .with_cache_dir(model_cache.to_path_buf());
    let mut model =
        TextEmbedding::try_new(options).map_err(|e| format!("loading the embedding model: {e}"))?;
    let mut index = TurboQuantIndex::new(EMBEDDING_DIMENSIONS, QUANTIZATION_BITS)
        .map_err(|e| format!("turbovec index: {e}"))?;
    for (number, batch) in chunks.chunks(EMBED_BATCH).enumerate() {
        let texts: Vec<String> = batch.iter().map(indexed_text).collect();
        let mut embedded = model.embed(texts, None).map_err(|e| e.to_string())?;
        let mut flat: Vec<f32> = Vec::with_capacity(embedded.len() * EMBEDDING_DIMENSIONS);
        for vector in embedded.iter_mut() {
            normalize(vector);
            if vector.len() != EMBEDDING_DIMENSIONS {
                return Err(format!(
                    "embedding width {} != {EMBEDDING_DIMENSIONS}",
                    vector.len()
                ));
            }
            flat.extend_from_slice(vector);
        }
        index.add(&flat);
        eprintln!(
            "code-chunker: embedded {}/{}",
            ((number + 1) * EMBED_BATCH).min(chunks.len()),
            chunks.len()
        );
    }
    Ok(index)
}
