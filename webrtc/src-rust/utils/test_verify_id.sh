#!/usr/bin/env bash
# Manual end-to-end test for POST /api/idp_verify (verify_id).
#
# Exercises the full chain: decode_qr -> request_api -> live IBP call ->
# parse_ibp_verification_html -> fetch_photo_as_base64 -> JSON response.
# Requires the Rust backend to be running locally (cd src-rust && cargo run)
# and `qrencode` + `jq` installed (`sudo apt-get install -y qrencode jq`).
# `file` is used to sanity-check the decoded photo_base64 field, if present.
set -euo pipefail

API_URL="${API_URL:-https://localhost:6969}"
WORKDIR="${WORKDIR:-./ibp_verify_test_output}"
mkdir -p "$WORKDIR"
# No cleanup trap on purpose — generated PNGs/base64 files are left in
# $WORKDIR after the script exits so you can inspect them afterward.

if ! command -v qrencode >/dev/null; then
    echo "qrencode not found. Install it with: sudo apt-get install -y qrencode" >&2
    exit 1
fi
if ! command -v jq >/dev/null; then
    echo "jq not found. Install it with: sudo apt-get install -y jq" >&2
    exit 1
fi
if ! command -v file >/dev/null; then
    echo "file not found. Install it with: sudo apt-get install -y file" >&2
    exit 1
fi

# id=NjM3MDc decodes to the real IBP roll id 63707 (a known-good record).
# id=99999999 has no matching record and should hit the 404/"not found" path.
declare -A CASES=(
    [found]="https://admin.myibp.ph/verify/user?id=NjM3MDc"
    [not_found]="https://admin.myibp.ph/verify/user?id=99999999"
)

run_case() {
    local name="$1" url="$2"
    local png="$WORKDIR/${name}.png"
    local b64="$WORKDIR/${name}.b64"

    echo "=== Case: $name ==="
    echo "QR content: $url"

    qrencode -o "$png" "$url"
    base64 -w0 "$png" > "$b64"

    local payload
    payload=$(jq -n --rawfile data "$b64" '{data: $data}')

    local response
    response=$(curl -sk -X POST "$API_URL/api/idp_verify" \
        -H "Content-Type: application/json" \
        -d "$payload")

    echo "--- Response ---"
    echo "$response" | jq .

    local photo_b64
    photo_b64=$(echo "$response" | jq -r '.photo_base64 // empty')
    if [[ -n "$photo_b64" ]]; then
        local photo_out="$WORKDIR/${name}_reference_photo"
        echo "$photo_b64" | sed 's/^data:[^,]*,//' | base64 -d > "$photo_out" 2>/dev/null || true
        echo "--- photo_base64 sanity check ---"
        if [[ -s "$photo_out" ]]; then
            file "$photo_out"
        else
            echo "photo_base64 present but failed to decode as a file — check the data URL format"
        fi
    else
        echo "--- photo_base64 not present in response (expected for the not_found case, or if the IBP photo fetch failed) ---"
    fi
    echo
}

for name in "${!CASES[@]}"; do
    run_case "$name" "${CASES[$name]}"
done

echo "Generated files kept in: $WORKDIR"
