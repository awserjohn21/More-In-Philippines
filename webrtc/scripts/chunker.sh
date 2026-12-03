#!/usr/bin/env bash
# Cuts this app's source into the chunks MoreInLaw - Offline's drafting helper searches, and
# refuses to produce one that leaks tests or looks wrong. deploy-production.sh
# runs it after every production deploy; it can be run by hand too.
#
# Usage (from anywhere): webrtc/scripts/chunker.sh <out-dir>
# Writes <out-dir>/chunk.json, <out-dir>/chunk.bin (its search vectors) and <out-dir>/meta.env.
# The embedding step downloads a ~90 MB model into $CHUNKER_MODEL_CACHE the first time.
set -euo pipefail
cd "$(dirname "$0")/.."

out_dir=${1:?usage: chunker.sh <out-dir>}
mkdir -p "$out_dir"
out_dir=$(cd "$out_dir" && pwd)
chunks="$out_dir/chunk.json"
vectors="$out_dir/chunk.bin"

# Tests run in release so the build after them reuses the same compiled dependencies (onnxruntime
# and friends are the slow part) instead of compiling them a second time in the debug profile.
(cd code-chunker && cargo test --release --quiet --features embed && cargo build --release --quiet --features embed)
chunker=${CARGO_TARGET_DIR:-code-chunker/target}/release/code-chunker

rm -f "$chunks" "$vectors"
"$chunker" --rust src-rust/src --ui src --out "$chunks"

# Checked on the output, not trusted from the chunker's rules: its skip lists can
# drift from the repo's test layout, and a leaked test fixture is searched like real code.
leaked=$(jq -r '[.[].file | select(test("__tests__|/test/|\\.test\\.|\\.spec\\."))] | unique | .[]' "$chunks")
if [ -n "$leaked" ]; then
  echo "chunker: test files leaked into the chunks:" >&2
  echo "$leaked" >&2
  exit 1
fi

bytes=$(wc -c < "$chunks")
if [ "$bytes" -lt 1000000 ] || [ "$bytes" -gt 20000000 ]; then
  echo "chunker: chunks are $bytes bytes, expected 1 MB to 20 MB" >&2
  exit 1
fi

jq -e 'any(.[]; .file == "src/main.rs") and any(.[]; .file | startswith("ui/"))' "$chunks" > /dev/null \
  || { echo "chunker: chunks have no src/main.rs or no ui/ file" >&2; exit 1; }

"$chunker" embed --chunks "$chunks" --out "$vectors" --model-cache "${CHUNKER_MODEL_CACHE:-$HOME/.cache/code-chunker}"
# Read back the way the phone reads it, so a file it would reject never reaches the upload.
"$chunker" check --chunks "$chunks" --vectors "$vectors"

bin_bytes=$(wc -c < "$vectors")
if [ "$bin_bytes" -lt 100000 ] || [ "$bin_bytes" -gt 20000000 ]; then
  echo "chunker: vectors are $bin_bytes bytes, expected 100 KB to 20 MB" >&2
  exit 1
fi

{
  echo "BYTES=$bytes"
  echo "BIN_BYTES=$bin_bytes"
  echo "BIN_SHA256=$(sha256sum "$vectors" | cut -d' ' -f1)"
  echo "SHA256=$(sha256sum "$chunks" | cut -d' ' -f1)"
  echo "FORMAT_VERSION=$("$chunker" --format-version)"
  echo "CHUNKS=$(jq length "$chunks")"
} > "$out_dir/meta.env"
cat "$out_dir/meta.env"
