use code_chunker::{chunk_source, code_before_tests, cut, to_json, Rules, AD_RULES};
use std::fs;
use std::path::Path;
use std::process::Command;

fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn files(chunks: &[code_chunker::Chunk]) -> Vec<String> {
    let mut names: Vec<String> = chunks.iter().map(|c| c.file.clone()).collect();
    names.dedup();
    names
}

#[test]
fn chunk_splits_on_lines_with_overlap() {
    let text: String = (1..=60)
        .map(|n| format!("let value_{n:02} = {n};\n"))
        .collect();
    let chunks = chunk_source(&text);
    assert!(chunks.len() > 1);
    let (start, first) = &chunks[0];
    assert_eq!(*start, 1);
    assert!(first.len() >= 1000 - 30 && !first.ends_with('\n'));
    let (second_start, second) = &chunks[1];
    let tail: Vec<&str> = first.lines().collect();
    let opening = second.lines().next().unwrap();
    assert!(tail.contains(&opening));
    let carried = second.lines().take_while(|l| tail.contains(l)).count();
    assert_eq!(*second_start, tail.len() - carried + 1);
    assert!(
        second
            .lines()
            .take(carried)
            .map(|l| l.len() + 1)
            .sum::<usize>()
            <= 200
    );
}

#[test]
fn trailing_overlap_only_is_not_re_emitted() {
    let line = "x".repeat(99);
    let text = vec![line; 10].join("\n");
    let chunks = chunk_source(&text);
    assert_eq!(chunks.len(), 1);
}

#[test]
fn tests_are_blanked_not_cut() {
    let text = "fn a() {}\n\n/// docs\n#[cfg(test)]\nmod tests {\n    fn t() {}\n}\nfn b() {}\n";
    let out = code_before_tests(text);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 8);
    assert_eq!(lines[0], "fn a() {}");
    assert_eq!(lines[7], "fn b() {}");
    assert!(lines[2..7].iter().all(|l| l.is_empty()));
}

#[test]
fn brace_in_test_string_does_not_end_module_early() {
    let text =
        "#[cfg(test)]\nmod tests {\n    const S: &str = \"}\";\n    fn t() {}\n}\nfn after() {}\n";
    let out = code_before_tests(text);
    assert!(!out.contains("fn t()"));
    assert!(out.contains("fn after()"));
}

#[test]
fn cfg_test_use_line_is_blanked() {
    let out = code_before_tests("#[cfg(test)]\nuse x;\nfn keep() {}\n");
    assert!(!out.contains("use x"));
    assert!(out.contains("fn keep()"));
}

#[test]
fn labels_rust_src_and_ui_prefix() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "x/src/a.rs", "fn a() {}\n");
    write(dir.path(), "ui/b/c.tsx", "export const c = 1;\n");
    let chunks = cut(&dir.path().join("x/src"), &dir.path().join("ui"), &AD_RULES);
    assert_eq!(files(&chunks), vec!["src/a.rs", "ui/b/c.tsx"]);
}

#[test]
fn always_on_skips() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "r/keep.rs", "fn k() {}\n");
    write(dir.path(), "r/foo_tests.rs", "fn t() {}\n");
    write(dir.path(), "u/keep.ts", "export const k = 1;\n");
    write(dir.path(), "u/types.d.ts", "declare const d: 1;\n");
    write(
        dir.path(),
        "u/fixture.local.ts",
        "export const secret = 1;\n",
    );
    let none = Rules {
        rust_skip_dirs: &[],
        ui_skip_dirs: &[],
        ui_skip_files: &[],
        ui_skip_suffixes: &[],
    };
    let chunks = cut(&dir.path().join("r"), &dir.path().join("u"), &none);
    assert_eq!(files(&chunks), vec!["src/keep.rs", "ui/keep.ts"]);
}

#[test]
fn ad_rules_skip_test_files() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "u/App.tsx", "export const A = 1;\n");
    write(dir.path(), "u/App.test.tsx", "test();\n");
    write(dir.path(), "u/a.spec.ts", "test();\n");
    write(dir.path(), "u/__tests__/x.ts", "test();\n");
    write(dir.path(), "u/test/y.ts", "test();\n");
    write(dir.path(), "u/__mocks__/z.ts", "mock();\n");
    write(
        dir.path(),
        "u/components/Contest.tsx",
        "export const C = 1;\n",
    );
    write(dir.path(), "r/main.rs", "fn main() {}\n");
    let chunks = cut(&dir.path().join("r"), &dir.path().join("u"), &AD_RULES);
    assert_eq!(
        files(&chunks),
        vec!["src/main.rs", "ui/App.tsx", "ui/components/Contest.tsx"]
    );
}

#[test]
fn rules_skip_dirs_files_suffixes() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "r/languages/l.rs", "fn l() {}\n");
    write(dir.path(), "r/templates/t.rs", "fn t() {}\n");
    write(dir.path(), "r/dictionary.ts", "ignored\n");
    write(dir.path(), "u/templates/t.ts", "export const t = 1;\n");
    write(dir.path(), "u/languages/l.ts", "export const l = 1;\n");
    write(dir.path(), "u/dictionary.ts", "export const d = 1;\n");
    write(dir.path(), "u/x.gen.ts", "export const g = 1;\n");
    let rules = Rules {
        rust_skip_dirs: &["languages"],
        ui_skip_dirs: &["templates"],
        ui_skip_files: &["dictionary.ts"],
        ui_skip_suffixes: &[".gen.ts"],
    };
    let chunks = cut(&dir.path().join("r"), &dir.path().join("u"), &rules);
    assert_eq!(
        files(&chunks),
        vec!["src/templates/t.rs", "ui/languages/l.ts"]
    );
}

#[test]
fn order_is_sorted_and_reproducible() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["b.rs", "a.rs", "c.rs"] {
        write(dir.path(), &format!("r/{name}"), "fn f() {}\n");
    }
    write(dir.path(), "u/z.ts", "export const z = 1;\n");
    write(dir.path(), "u/a.ts", "export const a = 1;\n");
    let a = to_json(&cut(
        &dir.path().join("r"),
        &dir.path().join("u"),
        &AD_RULES,
    ));
    let b = to_json(&cut(
        &dir.path().join("r"),
        &dir.path().join("u"),
        &AD_RULES,
    ));
    assert_eq!(a, b);
    let chunks = cut(&dir.path().join("r"), &dir.path().join("u"), &AD_RULES);
    assert_eq!(
        files(&chunks),
        vec!["src/a.rs", "src/b.rs", "src/c.rs", "ui/a.ts", "ui/z.ts"]
    );
}

#[test]
fn leading_blank_run_moves_start_line() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "r/a.rs", "\n\n\nfn a() {}\n");
    let chunks = cut(&dir.path().join("r"), &dir.path().join("none"), &AD_RULES);
    assert_eq!(chunks[0].start_line, 4);
    assert_eq!(chunks[0].content, "fn a() {}");
}

#[test]
fn json_shape_and_key_order() {
    let chunks = vec![code_chunker::Chunk {
        file: "src/a.rs".into(),
        chunk: 0,
        start_line: 3,
        content: "a \"b\"".into(),
    }];
    assert_eq!(
        to_json(&chunks),
        r#"[{"chunk":0,"content":"a \"b\"","file":"src/a.rs","startLine":3}]"#
    );
}

#[test]
fn multibyte_line_chunks_by_bytes() {
    let line = "é".repeat(60); // 120 bytes, 60 chars
    let text = vec![line; 10].join("\n");
    assert!(chunk_source(&text).len() >= 2);
}

fn bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_code-chunker"))
}

#[test]
fn cli_missing_root_fails() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "r/a.rs", "fn a() {}\n");
    let out = dir.path().join("out.json");
    let status = bin()
        .args([
            "--rust",
            dir.path().join("r").to_str().unwrap(),
            "--ui",
            dir.path().join("nope").to_str().unwrap(),
            "--out",
            out.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(1));
    assert!(!out.exists());
}

#[test]
fn cli_empty_chunks_fails() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("r")).unwrap();
    fs::create_dir_all(dir.path().join("u")).unwrap();
    let out = dir.path().join("out.json");
    let status = bin()
        .args([
            "--rust",
            dir.path().join("r").to_str().unwrap(),
            "--ui",
            dir.path().join("u").to_str().unwrap(),
            "--out",
            out.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(1));
    assert!(!out.exists());
}

#[test]
fn cli_writes_chunks_and_prints_format_version() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "r/a.rs", "fn a() {}\n");
    write(dir.path(), "u/b.ts", "export const b = 1;\n");
    let out = dir.path().join("out.json");
    let status = bin()
        .args([
            "--rust",
            dir.path().join("r").to_str().unwrap(),
            "--ui",
            dir.path().join("u").to_str().unwrap(),
            "--out",
            out.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(status.success());
    assert!(fs::read_to_string(&out).unwrap().contains("\"src/a.rs\""));
    let v = bin().arg("--format-version").output().unwrap();
    assert_eq!(String::from_utf8_lossy(&v.stdout).trim(), "1");
}
