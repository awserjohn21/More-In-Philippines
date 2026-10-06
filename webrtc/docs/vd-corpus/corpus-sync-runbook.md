# Corpus sync runbook

Every Monday at 8:00 AM PHT the **Corpus sync** workflow (`.github/workflows/corpus-sync.yaml`)
cuts MIL - Online's source into a search corpus and publishes it to a private bucket, where
MIL - Offline's drafting helper picks it up. The cutter is `webrtc/code-cutter`; the script that
runs it and checks its output is `webrtc/scripts/cut-corpus.sh`.

This page is the one-time setup. It needs project owner rights on `white-list-504802-c8`.

## 1. Create the bucket

```bash
gcloud storage buckets create gs://autodrafter-vd-corpus \
  --project=white-list-504802-c8 \
  --location=asia-southeast1 \
  --default-storage-class=STANDARD \
  --uniform-bucket-level-access \
  --public-access-prevention
```

## 2. Delete old corpora after 60 days

`latest.json` is rewritten every week, so its age keeps resetting; only old `corpus/<sha>/` objects expire.

```bash
cat > lifecycle.json <<'JSON'
{"rule": [{"action": {"type": "Delete"},
           "condition": {"age": 60, "matchesPrefix": ["corpus/"]}}]}
JSON
gcloud storage buckets update gs://autodrafter-vd-corpus --lifecycle-file=lifecycle.json
```

## 3. Let the deploy account write

The workflow signs in as `cd-deployer`, the same account CD uses. It can add new objects freely,
but may overwrite only `latest.json`, because overwriting needs delete rights.

```bash
SA=serviceAccount:cd-deployer@white-list-504802-c8.iam.gserviceaccount.com
gcloud storage buckets add-iam-policy-binding gs://autodrafter-vd-corpus \
  --member="$SA" --role=roles/storage.objectCreator
gcloud storage buckets add-iam-policy-binding gs://autodrafter-vd-corpus \
  --member="$SA" --role=roles/storage.objectUser \
  --condition='expression=resource.name == "projects/_/buckets/autodrafter-vd-corpus/objects/corpus/latest.json",title=latest-json-only'
```

If the first run fails with a 403 on `storage.objects.get` during the corpus upload
(`--no-clobber` checks whether the object exists), also grant `roles/storage.objectViewer` to
`cd-deployer` on the bucket. It is read access to this app's own code, which the job already has.

## 4. The reader account

```bash
gcloud iam service-accounts create vd-helper-reader --project=white-list-504802-c8
gcloud storage buckets add-iam-policy-binding gs://autodrafter-vd-corpus \
  --member="serviceAccount:vd-helper-reader@white-list-504802-c8.iam.gserviceaccount.com" \
  --role=roles/storage.objectViewer
```

Its key is created later, when the helper is set up. Don't create one now.

## 5. Optional repository variable

The workflow falls back to `autodrafter-vd-corpus`. Set the `CORPUS_BUCKET` repository variable
only if you used a different bucket name.

## Running it by hand

Schedules and manual runs only work from the default branch, so this waits until the workflow is
merged to `main`. Then: Actions → **Corpus sync** → Run workflow.

To check the result:

```bash
gcloud storage ls -l gs://autodrafter-vd-corpus/corpus/
gcloud storage cat gs://autodrafter-vd-corpus/corpus/latest.json
gcloud storage cp gs://autodrafter-vd-corpus/corpus/<sha>/source_corpus.json . && sha256sum source_corpus.json
```

The downloaded file's sha256 must equal `sha256` in `latest.json`.

To cut it locally without uploading: `bash webrtc/scripts/cut-corpus.sh /tmp/corpus` (needs Rust and `jq`).

## If the run fails

- **Before "Sign in to Google Cloud"**: the cutter's tests or the corpus self-check failed. Nothing was uploaded.
  The self-check fails on test files in the corpus, on a size outside 1–20 MB, or on a missing `src/main.rs` or `ui/` file.
- **During upload**: `latest.json` isn't written, so the helper keeps last week's corpus.
- **A re-run on the same commit** keeps the existing corpus and rewrites `latest.json` with the same content.

## Keeping in step with MIL - Offline

`webrtc/code-cutter` is a copy of the cutter in MIL - Offline's `mil-offline/src-tauri/build.rs`
(`chunk_source`, `code_before_tests`, `item_end`). When MIL - Offline changes its chunking, its
test blanking or its corpus JSON shape, port the change here and bump `FORMAT_VERSION` in
`code-cutter/src/lib.rs`. The helper should refuse a `format_version` it doesn't know.

When the port was last verified: with VD's own skip rules, this cutter produced a byte-identical
corpus to VD's build script (sha256 `54d6bc12…e6f5`, 2026-10-06).

What the corpus leaves out: the paywall crate (`src-rust/paywall/src`), and every test file.
