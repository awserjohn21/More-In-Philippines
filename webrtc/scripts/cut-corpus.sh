#!/usr/bin/env bash
# Cuts this app's source into the corpus MIL - Offline's drafting helper searches, and
# refuses to produce one that leaks tests or looks wrong. The Monday corpus-sync workflow
# runs it; it can be run by hand too.
#
# Usage (from anywhere): webrtc/scripts/cut-corpus.sh <out-dir>
# Writes <out-dir>/source_corpus.json and <out-dir>/meta.env.
set -euo pipefail
cd "$(dirname "$0")/.."

out_dir=${1:?usage: cut-corpus.sh <out-dir>}
mkdir -p "$out_dir"
out_dir=$(cd "$out_dir" && pwd)
corpus="$out_dir/source_corpus.json"

(cd code-cutter && cargo test --quiet && cargo build --release --quiet)
cutter=code-cutter/target/release/code-cutter

rm -f "$corpus"
"$cutter" --rust src-rust/src --ui src --out "$corpus"

# Checked on the output, not trusted from the cutter's rules: the cutter's skip lists can
# drift from the repo's test layout, and a leaked test fixture is searched like real code.
leaked=$(jq -r '[.[].file | select(test("__tests__|/test/|\\.test\\.|\\.spec\\."))] | unique | .[]' "$corpus")
if [ -n "$leaked" ]; then
  echo "cut-corpus: test files leaked into the corpus:" >&2
  echo "$leaked" >&2
  exit 1
fi

bytes=$(wc -c < "$corpus")
if [ "$bytes" -lt 1000000 ] || [ "$bytes" -gt 20000000 ]; then
  echo "cut-corpus: corpus is $bytes bytes, expected 1 MB to 20 MB" >&2
  exit 1
fi

jq -e 'any(.[]; .file == "src/main.rs") and any(.[]; .file | startswith("ui/"))' "$corpus" > /dev/null \
  || { echo "cut-corpus: corpus has no src/main.rs or no ui/ file" >&2; exit 1; }

{
  echo "BYTES=$bytes"
  echo "SHA256=$(sha256sum "$corpus" | cut -d' ' -f1)"
  echo "FORMAT_VERSION=$("$cutter" --format-version)"
  echo "CHUNKS=$(jq length "$corpus")"
} > "$out_dir/meta.env"
cat "$out_dir/meta.env"
