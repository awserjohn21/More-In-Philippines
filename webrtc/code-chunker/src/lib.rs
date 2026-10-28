//! Cuts this app's source into the chunks MoreInLaw - Offline's drafting helper reads: Rust
//! files labelled `src/…` and frontend files labelled `ui/…`, split into overlapping chunks
//! with their real start line, tests blanked out. The chunking, the test blanking and the JSON
//! shape are copied from MoreInLaw - Offline's `build.rs` and must stay compatible with its
//! `rag_source`; bump `FORMAT_VERSION` when either changes. If the chunks are wrong, a bug
//! report finds no code, or the wrong code, to draft a fix from.

use std::path::{Path, PathBuf};

#[cfg(feature = "embed")]
pub mod vectors;

/// Bump when the JSON shape or the chunking changes, so a loader can refuse a mismatch.
pub const FORMAT_VERSION: u32 = 1;

pub struct Rules<'a> {
    pub rust_skip_dirs: &'a [&'a str],
    pub ui_skip_dirs: &'a [&'a str],
    pub ui_skip_files: &'a [&'a str],
    pub ui_skip_suffixes: &'a [&'a str],
}

/// Test code is left out: its string fixtures match queries about themselves, and a note
/// cannot be anchored inside a test.
pub const AD_RULES: Rules<'static> = Rules {
    rust_skip_dirs: &[],
    ui_skip_dirs: &["__tests__", "test", "__mocks__"],
    ui_skip_files: &[],
    ui_skip_suffixes: &[".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"],
};

#[derive(Clone)]
pub struct Chunk {
    pub file: String,
    pub chunk: usize,
    pub start_line: usize,
    pub content: String,
}

/// AllMiniLML6V2 truncates at 512 tokens, so stay well under it or a chunk's
/// tail embeds as nothing. ~1000 chars of Rust is around 250 tokens.
const CHUNK_MAX_CHARACTERS: usize = 1000;
/// So a function split across a boundary is retrievable from either side.
const CHUNK_OVERLAP_CHARACTERS: usize = 200;

/// Splits on line boundaries — half a line of Rust reads as a syntax error.
pub fn chunk_source(text: &str) -> Vec<(usize, String)> {
    let lines: Vec<&str> = text.lines().collect();
    let mut chunks: Vec<(usize, String)> = vec![];
    let mut current: Vec<&str> = vec![];
    let mut current_chars: usize = 0;
    let mut start_line: usize = 1;
    // Carried over from the chunk just emitted; a trailing run of only these
    // is already indexed.
    let mut carried: usize = 0;

    for (offset, line) in lines.iter().enumerate() {
        current.push(line);
        current_chars += line.len() + 1;

        if current_chars >= CHUNK_MAX_CHARACTERS {
            chunks.push((start_line, current.join("\n")));

            // Reopen the next chunk with the tail of this one.
            let mut overlap: Vec<&str> = vec![];
            let mut overlap_chars: usize = 0;
            for previous in current.iter().rev() {
                if overlap_chars + previous.len() + 1 > CHUNK_OVERLAP_CHARACTERS {
                    break;
                }
                overlap_chars += previous.len() + 1;
                overlap.insert(0, previous);
            }

            // `offset` is 0-based, so the next chunk opens `overlap.len()`
            // lines before the following one.
            start_line = offset + 2 - overlap.len();
            carried = overlap.len();
            current = overlap;
            current_chars = overlap_chars;
        }
    }

    if current.len() > carried {
        chunks.push((start_line, current.join("\n")));
    }

    chunks
}

/// The file with its tests blanked out, which is the part a note can be placed in.
///
/// Two reasons, the second measured:
///
/// - `annotation::build_files` refuses to anchor inside a test module, so
///   retrieving one spends a slot on code no note can go in.
/// - Test fixtures are full of arbitrary string literals, and those literals
///   match queries about themselves. "I want a zebra" retrieved
///   `vec!["zebra".to_string()]` from a test asserting on that very word, and
///   nothing else. Same reason `languages` is skipped above.
///
/// Blanked, not cut: a file used to be cut at its first `#[cfg(test)]`, which
/// dropped everything below a test module in the middle of a file, 703 lines of
/// document drafting commands among them. Blank lines keep every later line at
/// its real number, which is what a note is anchored by.
pub fn code_before_tests(text: &str) -> String {
    let mut lines: Vec<&str> = text.lines().collect();
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at].trim_end();
        if !(line == "#[cfg(test)]" || line.starts_with("#[cfg(all(test")) {
            at += 1;
            continue;
        }
        // Its doc comment and other attributes go with it, or they would be
        // left describing nothing.
        let mut above = at;
        while above > 0 && {
            let prior = lines[above - 1].trim_start();
            prior.starts_with("///") || prior.starts_with("#[")
        } {
            above -= 1;
            lines[above] = "";
        }
        lines[at] = "";
        at += 1;
        while at < lines.len() && lines[at].starts_with("#[") {
            lines[at] = "";
            at += 1;
        }
        if at < lines.len() && lines[at].trim_end().ends_with(';') {
            lines[at] = "";
            at += 1;
            continue;
        }
        let end = item_end(&lines, at);
        for line in &mut lines[at..=end] {
            *line = "";
        }
        at = end + 1;
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

#[derive(Clone, Copy)]
enum Lexed {
    Code,
    LineComment,
    BlockComment(usize),
    Str,
    RawStr(usize),
}

/// The line holding the brace that closes the first `{` at or after `from`.
///
/// Braces inside strings, character literals and comments do not count. The
/// end used to be the first `}` in column zero, and a test module holding a
/// fixture string of Rust code ended there, leaving the rest of the module in
/// the chunks to be searched and sent.
fn item_end(lines: &[&str], from: usize) -> usize {
    let (mut depth, mut opened, mut state) = (0usize, false, Lexed::Code);
    for (at, line) in lines.iter().enumerate().skip(from) {
        let chars: Vec<char> = line.chars().collect();
        if matches!(state, Lexed::LineComment) {
            state = Lexed::Code;
        }
        let mut i = 0;
        while i < chars.len() {
            let (c, next) = (chars[i], chars.get(i + 1).copied());
            match state {
                Lexed::Code => {
                    let after_ident =
                        i > 0 && (chars[i - 1].is_alphanumeric() || chars[i - 1] == '_');
                    if c == '/' && next == Some('/') {
                        state = Lexed::LineComment;
                        break;
                    } else if c == '/' && next == Some('*') {
                        state = Lexed::BlockComment(1);
                        i += 1;
                    } else if c == '"' {
                        state = Lexed::Str;
                    } else if c == 'r'
                        && matches!(next, Some('"' | '#'))
                        && (!after_ident || (i == 1 && chars[0] == 'b'))
                    {
                        let mut j = i + 1;
                        while chars.get(j) == Some(&'#') {
                            j += 1;
                        }
                        if chars.get(j) == Some(&'"') {
                            state = Lexed::RawStr(j - i - 1);
                            i = j;
                        }
                    } else if c == '\'' {
                        // A character literal, or a lifetime, which is left alone.
                        if next == Some('\\') {
                            let mut j = i + 3;
                            while j < chars.len() && chars[j] != '\'' {
                                j += 1;
                            }
                            i = j;
                        } else if chars.get(i + 2) == Some(&'\'') {
                            i += 2;
                        }
                    } else if c == '{' {
                        depth += 1;
                        opened = true;
                    } else if c == '}' {
                        depth = depth.saturating_sub(1);
                        if opened && depth == 0 {
                            return at;
                        }
                    }
                }
                Lexed::LineComment => break,
                Lexed::BlockComment(nested) => {
                    if c == '*' && next == Some('/') {
                        state = if nested == 1 {
                            Lexed::Code
                        } else {
                            Lexed::BlockComment(nested - 1)
                        };
                        i += 1;
                    } else if c == '/' && next == Some('*') {
                        state = Lexed::BlockComment(nested + 1);
                        i += 1;
                    }
                }
                Lexed::Str => {
                    if c == '\\' {
                        i += 1;
                    } else if c == '"' {
                        state = Lexed::Code;
                    }
                }
                Lexed::RawStr(hashes) => {
                    if c == '"' && (1..=hashes).all(|k| chars.get(i + k) == Some(&'#')) {
                        state = Lexed::Code;
                        i += hashes;
                    }
                }
            }
            i += 1;
        }
    }
    lines.len() - 1
}

fn collect_rust_sources(dir: &Path, rules: &Rules, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return; // fewer chunks, not a failed build
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path.is_dir() {
            if !rules.rust_skip_dirs.contains(&name.as_str()) {
                collect_rust_sources(&path, rules, out);
            }
        } else if path.extension().is_some_and(|ext| ext == "rs")
            // A whole file of tests has no `#[cfg(test)]` line to cut at, and
            // its fixtures match queries about themselves.
            && !name.ends_with("tests.rs")
        {
            out.push(path);
        }
    }
}

/// `*.local.ts` files are never indexed: they are git-ignored fixtures seeded
/// from a real client matter. Indexed, that text would ship inside the chunks and
/// could be named in a pull request published to public relays.
fn collect_frontend_sources(dir: &Path, rules: &Rules, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path.is_dir() {
            if !rules.ui_skip_dirs.contains(&name.as_str()) {
                collect_frontend_sources(&path, rules, out);
            }
        } else if (name.ends_with(".ts") || name.ends_with(".tsx"))
            && !name.ends_with(".d.ts")
            && !name.contains(".local.")
            && !rules.ui_skip_files.contains(&name.as_str())
            && !rules
                .ui_skip_suffixes
                .iter()
                .any(|suffix| name.ends_with(suffix))
        {
            out.push(path);
        }
    }
}

/// `ui/` rather than the frontend's own `src/`, which would collide with the Rust side's.
/// Forward slashes, to match the paths a captured panic reports. A missing root gives a
/// set of chunks; the command-line tool rejects that before calling this.
pub fn cut(rust_root: &Path, ui_root: &Path, rules: &Rules) -> Vec<Chunk> {
    let mut rust: Vec<PathBuf> = vec![];
    collect_rust_sources(rust_root, rules, &mut rust);
    let mut ui: Vec<PathBuf> = vec![];
    collect_frontend_sources(ui_root, rules, &mut ui);
    // read_dir order is not stable across filesystems; keep builds reproducible.
    rust.sort();
    ui.sort();

    let labelled = rust
        .into_iter()
        .map(|path| {
            let rest = path
                .strip_prefix(rust_root)
                .expect("walked under the rust root");
            let label = format!("src/{}", rest.to_string_lossy().replace('\\', "/"));
            (path, label)
        })
        .chain(ui.into_iter().map(|path| {
            let rest = path
                .strip_prefix(ui_root)
                .expect("walked under the ui root");
            let label = format!("ui/{}", rest.to_string_lossy().replace('\\', "/"));
            (path, label)
        }));

    let mut all_chunks: Vec<Chunk> = vec![];
    for (path, display) in labelled {
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let text = if display.ends_with(".rs") {
            code_before_tests(&text)
        } else {
            text
        };
        // Blanked tests leave blank runs; a chunk opens on its first real line,
        // and its start line moves with it so line numbers stay true.
        let chunks = chunk_source(&text)
            .into_iter()
            .filter_map(|(start_line, content)| {
                let lines: Vec<&str> = content.lines().collect();
                let first = lines.iter().position(|line| !line.trim().is_empty())?;
                let last = lines.iter().rposition(|line| !line.trim().is_empty())?;
                Some((start_line + first, lines[first..=last].join("\n")))
            });
        for (index, (start_line, content)) in chunks.enumerate() {
            all_chunks.push(Chunk {
                file: display.clone(),
                chunk: index,
                start_line,
                content,
            });
        }
    }
    all_chunks
}

/// Keys in the order MoreInLaw - Offline's own chunker writes them, so the two files compare byte for byte.
pub fn to_json(chunks: &[Chunk]) -> String {
    let objects: Vec<serde_json::Value> = chunks
        .iter()
        .map(|c| {
            serde_json::json!({
                "file": c.file,
                "chunk": c.chunk,
                "startLine": c.start_line,
                "content": c.content,
            })
        })
        .collect();
    serde_json::to_string(&objects).expect("encode chunks")
}
