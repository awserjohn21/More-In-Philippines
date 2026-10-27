#![cfg(feature = "embed")]

use std::process::Command;

use code_chunker::vectors::{
    decode, encode, hash, indexed_text, parse, EMBEDDING_DIMENSIONS, QUANTIZATION_BITS,
};
use turbovec::TurboQuantIndex;

const CHUNKS: &str = r#"[
 {"file":"src/a.rs","chunk":0,"startLine":1,"content":"//! Books a slot.\n//! Second line.\n\nfn book() {}\n"},
 {"file":"ui/C.tsx","chunk":0,"startLine":1,"content":"// Shows the room.\n// More.\n\nexport function C() {}\n"},
 {"file":"ui/C.tsx","chunk":1,"startLine":40,"content":"// not a summary\nconst x = 1;\n"},
 {"file":"src/d.rs","chunk":0,"startLine":1,"content":"//! Only a summary.\n"}
]"#;

fn sample_index(count: usize) -> TurboQuantIndex {
    let mut index = TurboQuantIndex::new(EMBEDDING_DIMENSIONS, QUANTIZATION_BITS).expect("index");
    let mut flat = Vec::new();
    for i in 0..count {
        let mut v: Vec<f32> = (0..EMBEDDING_DIMENSIONS)
            .map(|d| ((i * 31 + d) as f32) * 0.001)
            .collect();
        let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        v.iter_mut().for_each(|x| *x /= norm);
        flat.extend_from_slice(&v);
    }
    index.add(&flat);
    index
}

fn encoded(json: &str) -> Vec<u8> {
    let chunks = parse(json).unwrap();
    encode(&sample_index(chunks.len()), json, &chunks)
}

#[test]
fn hash_is_vds() {
    // Worked out by hand from MoreInLaw - Offline's rag_source/hash.rs.
    assert_eq!(hash(""), 4601193629175761);
    assert_eq!(hash("hello"), 2590856487044069224);
    assert_eq!(hash("hellp"), 2590862417509067241);
    assert_eq!(hash("chunk 1"), -115817031578781192);
}

#[test]
fn indexed_text_skips_the_summary() {
    let chunks = parse(CHUNKS).unwrap();
    assert_eq!(
        indexed_text(&chunks[0]),
        "// src/a.rs (chunk 0, from line 4)\nfn book() {}"
    );
    assert_eq!(
        indexed_text(&chunks[1]),
        "// ui/C.tsx (chunk 0, from line 4)\nexport function C() {}"
    );
    assert_eq!(
        indexed_text(&chunks[2]),
        "// ui/C.tsx (chunk 1, from line 40)\n// not a summary\nconst x = 1;"
    );
    assert_eq!(
        indexed_text(&chunks[3]),
        "// src/d.rs (chunk 0, from line 1)\n//! Only a summary."
    );
}

#[test]
fn header_is_vds_layout() {
    let bytes = encoded(CHUNKS);
    assert_eq!(&bytes[0..4], b"VDCC");
    assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 3);
    assert_eq!(
        i64::from_le_bytes(bytes[8..16].try_into().unwrap()),
        hash(CHUNKS)
    );
    assert_eq!(u32::from_le_bytes(bytes[16..20].try_into().unwrap()), 4);
    assert_eq!(u32::from_le_bytes(bytes[20..24].try_into().unwrap()), 384);
    assert_eq!(u32::from_le_bytes(bytes[24..28].try_into().unwrap()), 4);
    let texts: Vec<String> = parse(CHUNKS).unwrap().iter().map(indexed_text).collect();
    assert_eq!(
        i64::from_le_bytes(bytes[28..36].try_into().unwrap()),
        hash(&texts.join("\0"))
    );
}

#[test]
fn own_vectors_decode() {
    let chunks = parse(CHUNKS).unwrap();
    let index = decode(&encoded(CHUNKS), CHUNKS, &chunks).expect("accepted");
    assert_eq!(index.len(), 4);
}

#[test]
fn vectors_for_other_json_are_rejected() {
    let chunks = parse(CHUNKS).unwrap();
    let changed = CHUNKS.replace("book()", "book(1)");
    assert!(decode(&encoded(CHUNKS), &changed, &chunks).is_none());
}

#[test]
fn wrong_count_and_truncated_files_are_rejected() {
    let three = parse(CHUNKS).unwrap()[..3].to_vec();
    assert!(decode(&encoded(CHUNKS), CHUNKS, &three).is_none());
    let bytes = encoded(CHUNKS);
    let chunks = parse(CHUNKS).unwrap();
    assert!(decode(&bytes[..bytes.len() - 10], CHUNKS, &chunks).is_none());
    assert!(decode(&bytes[..20], CHUNKS, &chunks).is_none());
}

#[test]
fn check_command_names_the_mismatch() {
    let dir = tempfile::tempdir().unwrap();
    let json = dir.path().join("chunk.json");
    let bin = dir.path().join("chunk.bin");
    std::fs::write(&json, CHUNKS).unwrap();
    std::fs::write(&bin, encoded(CHUNKS)).unwrap();
    let run = || {
        Command::new(env!("CARGO_BIN_EXE_code-chunker"))
            .args(["check", "--chunks"])
            .arg(&json)
            .arg("--vectors")
            .arg(&bin)
            .output()
            .unwrap()
    };
    assert!(run().status.success());
    std::fs::write(&json, CHUNKS.replace("book()", "book(1)")).unwrap();
    let bad = run();
    assert_eq!(bad.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&bad.stderr).contains("do not match"),
        "{:?}",
        bad
    );
}

#[test]
fn embed_without_chunks_fails() {
    let out = Command::new(env!("CARGO_BIN_EXE_code-chunker"))
        .args([
            "embed",
            "--chunks",
            "/nonexistent/chunk.json",
            "--out",
            "/tmp/never.bin",
            "--model-cache",
            "/tmp/m",
        ])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
}
