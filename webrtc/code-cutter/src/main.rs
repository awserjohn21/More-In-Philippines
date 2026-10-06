//! Command-line front end for the corpus cutter. Unlike a build script it refuses a missing
//! root or an empty corpus, so a mistyped path can never upload an empty corpus.

use std::path::PathBuf;
use std::process::exit;

use code_cutter::{cut, to_json, AD_RULES, FORMAT_VERSION};

fn fail(message: &str) -> ! {
    eprintln!("code-cutter: {message}");
    exit(1);
}

fn main() {
    let mut rust = None;
    let mut ui = None;
    let mut out = None;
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
        fail("usage: code-cutter --rust <dir> --ui <dir> --out <file> | --format-version");
    };
    for root in [&rust, &ui] {
        if !root.is_dir() {
            fail(&format!("{} is not a directory", root.display()));
        }
    }
    let chunks = cut(&rust, &ui, &AD_RULES);
    if chunks.is_empty() {
        fail("the corpus is empty");
    }
    if let Err(error) = std::fs::write(&out, to_json(&chunks)) {
        fail(&format!("cannot write {}: {error}", out.display()));
    }
    eprintln!("code-cutter: {} chunks", chunks.len());
}
