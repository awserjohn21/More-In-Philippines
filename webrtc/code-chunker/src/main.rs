//! Command-line front end for the chunker. Unlike a build script it refuses a missing
//! root or an empty result, so a mistyped path can never upload an empty chunk file.

use std::path::PathBuf;
use std::process::exit;

use code_chunker::{cut, to_json, AD_RULES, FORMAT_VERSION};

fn fail(message: &str) -> ! {
    eprintln!("code-chunker: {message}");
    exit(1);
}

/// `embed` and `check`: the search vectors for a chunk file already on disk.
#[cfg(feature = "embed")]
fn vectors_command(command: &str, args: impl Iterator<Item = String>) {
    use code_chunker::vectors::{decode, embed_chunks, encode, parse};
    let (mut chunks_file, mut bin, mut model_cache) = (None, None, None);
    let mut args = args;
    while let Some(arg) = args.next() {
        let value = args.next().map(PathBuf::from);
        match arg.as_str() {
            "--chunks" => chunks_file = value,
            "--out" | "--vectors" => bin = value,
            "--model-cache" => model_cache = value,
            other => fail(&format!("unknown argument {other}")),
        }
    }
    let (Some(chunks_file), Some(bin)) = (chunks_file, bin) else {
        fail("usage: code-chunker embed --chunks <json> --out <bin> --model-cache <dir> | check --chunks <json> --vectors <bin>");
    };
    let json = std::fs::read_to_string(&chunks_file)
        .unwrap_or_else(|e| fail(&format!("cannot read {}: {e}", chunks_file.display())));
    let chunks = parse(&json).unwrap_or_else(|e| fail(&e));
    if command == "check" {
        let bytes = std::fs::read(&bin)
            .unwrap_or_else(|e| fail(&format!("cannot read {}: {e}", bin.display())));
        if decode(&bytes, &json, &chunks).is_none() {
            fail("the vectors and the chunks do not match");
        }
        eprintln!("code-chunker: vectors accepted for {} chunks", chunks.len());
        return;
    }
    let Some(model_cache) = model_cache else {
        fail("embed needs --model-cache")
    };
    let index = embed_chunks(&chunks, &model_cache).unwrap_or_else(|e| fail(&e));
    // tmp + rename, so a kill mid-write cannot leave a truncated file for the upload to find.
    let temporary = bin.with_extension("tmp");
    std::fs::write(&temporary, encode(&index, &json, &chunks))
        .and_then(|_| std::fs::rename(&temporary, &bin))
        .unwrap_or_else(|e| fail(&format!("cannot write {}: {e}", bin.display())));
    eprintln!("code-chunker: vectors for {} chunks", chunks.len());
}

fn main() {
    let mut rust = None;
    let mut ui = None;
    let mut out = None;
    #[cfg(feature = "embed")]
    {
        let all: Vec<String> = std::env::args().skip(1).collect();
        if let Some(command @ ("embed" | "check")) = all.first().map(String::as_str) {
            return vectors_command(command, all[1..].iter().cloned());
        }
    }
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--format-version" => {
                println!("{FORMAT_VERSION}");
                return;
            }
            "--rust" => rust = args.next().map(PathBuf::from),
            "--ui" => ui = args.next().map(PathBuf::from),
            "--out" => out = args.next().map(PathBuf::from),
            other => fail(&format!("unknown argument {other}")),
        }
    }
    let (Some(rust), Some(ui), Some(out)) = (rust, ui, out) else {
        fail("usage: code-chunker --rust <dir> --ui <dir> --out <file> | --format-version");
    };
    for root in [&rust, &ui] {
        if !root.is_dir() {
            fail(&format!("{} is not a directory", root.display()));
        }
    }
    let chunks = cut(&rust, &ui, &AD_RULES);
    if chunks.is_empty() {
        fail("the chunks are empty");
    }
    if let Err(error) = std::fs::write(&out, to_json(&chunks)) {
        fail(&format!("cannot write {}: {error}", out.display()));
    }
    eprintln!("code-chunker: {} chunks", chunks.len());
}
