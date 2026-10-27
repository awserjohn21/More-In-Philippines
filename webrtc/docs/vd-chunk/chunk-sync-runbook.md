# Chunk sync runbook

After every pull request merged into `main`, once deploy succeeds, the `chunk-sync` job of the CI
workflow (`.github/workflows/ci.yaml`) cuts MoreInLaw - Online's source into a set of search chunks (`chunk.json`), works out its search vectors
(`chunk.bin`, about 5 minutes, so phones don't have to) and publishes both to a private bucket,
where MoreInLaw - Offline picks them up. It does nothing when the chunked source (`webrtc/src-rust/src`,
`webrtc/src`, `webrtc/code-chunker`, `webrtc/scripts/chunker.sh`) is unchanged since the published commit. The chunker is `webrtc/code-chunker`; the script that runs it
and checks its output is `webrtc/scripts/chunker.sh`. The first run downloads a ~90 MB embedding
model into `~/.cache/code-chunker` on the runner (override with `CHUNKER_MODEL_CACHE`).

This page is the one-time setup. It needs project owner rights on `white-list-504802-c8`.

## 1. Create the bucket

```bash
gcloud storage buckets create gs://moreinlaw-chunk \
  --project=white-list-504802-c8 \
  --location=asia-southeast1 \
  --default-storage-class=STANDARD \
  --uniform-bucket-level-access \
  --public-access-prevention
```

## 2. Delete old chunks after 30 days

`latest.json` and the live `chunk/<sha>/` are replaced on every merge that changes the chunked source, so only a 30-day stretch with no such merge expires the live copy (the endpoint then answers 204 until the next one).

```bash
cat > lifecycle.json <<'JSON'
{"rule": [{"action": {"type": "Delete"},
           "condition": {"age": 30, "matchesPrefix": ["chunk/"]}}]}
JSON
gcloud storage buckets update gs://moreinlaw-chunk --lifecycle-file=lifecycle.json
```

## 3. Let the deploy account write

The workflow signs in as `cd-deployer`, the same account CD uses. It can add new objects freely,
but may overwrite only `latest.json`, because overwriting needs delete rights.

```bash
SA=serviceAccount:cd-deployer@white-list-504802-c8.iam.gserviceaccount.com
gcloud storage buckets add-iam-policy-binding gs://moreinlaw-chunk \
  --member="$SA" --role=roles/storage.objectCreator
gcloud storage buckets add-iam-policy-binding gs://moreinlaw-chunk \
  --member="$SA" --role=roles/storage.objectUser \
  --condition='expression=resource.name == "projects/_/buckets/moreinlaw-chunk/objects/chunk/latest.json",title=latest-json-only'
```

If the first run fails with a 403 on `storage.objects.get` during the chunk upload
(`--no-clobber` checks whether the object exists), also grant `roles/storage.objectViewer` to
`cd-deployer` on the bucket. It is read access to this app's own code, which the job already has.

## 4. The reader account

The backend signs phone download links as the VM's own service account, so no key is stored
anywhere (the org policy `iam.disableServiceAccountKeyCreation` forbids creating one). The VM
runs as `751206866646-compute@developer.gserviceaccount.com`; it needs:

```bash
SA=751206866646-compute@developer.gserviceaccount.com
gcloud services enable iamcredentials.googleapis.com --project=white-list-504802-c8
gcloud storage buckets add-iam-policy-binding gs://moreinlaw-chunk \
  --member="serviceAccount:$SA" --role=roles/storage.objectViewer
gcloud iam service-accounts add-iam-policy-binding $SA \
  --member="serviceAccount:$SA" --role=roles/iam.serviceAccountTokenCreator
```

Then set `CHUNK_SIGNING_SA=$SA` in `.env.deploy` on the VM. With it unset the backend falls back
to the `STORAGE_*` key, which is what local development and CI use.

## 5. Optional repository variable

The workflow falls back to `moreinlaw-chunk`. Set the `CHUNK_BUCKET` repository variable
only if you used a different bucket name. Once the backend serves the chunks to phones (Phase C), it reads the
same name from `CHUNK_BUCKET` in `.env.deploy`.

## Running it by hand

It runs only on pushes to `main`. To publish again, re-run the `chunk-sync` job from that commit's CI
run (it skips itself if the chunked source is unchanged since the published commit).

To check the result:

```bash
gcloud storage ls -l gs://moreinlaw-chunk/chunk/
gcloud storage cat gs://moreinlaw-chunk/chunk/latest.json
gcloud storage cp gs://moreinlaw-chunk/chunk/<sha>/chunk.json . && sha256sum chunk.json
gcloud storage cp gs://moreinlaw-chunk/chunk/<sha>/chunk.bin . && sha256sum chunk.bin
```

Each downloaded file's sha256 must equal `sha256` (json) and `bin_sha256` (bin) in `latest.json`.

To cut it locally without uploading: `bash webrtc/scripts/chunker.sh /tmp/chunk` (needs Rust and `jq`; writes `chunk.json` and `chunk.bin`).

## If the run fails

- **During "Cut the chunks"**: the chunker's tests, the embedding step, or the chunk self-check failed. Nothing was uploaded.
  The self-check fails on test files in the chunks, on a size outside 1–20 MB, or on a missing `src/main.rs` or `ui/` file.
- **During upload**: `latest.json` isn't written (it is written last, after both files), so the helper keeps the previous chunks.
- **A re-run** stops early when the chunked source is unchanged since the commit `latest.json` names.
- **A corrupt toolchain or build**, or wanting a newer Rust: delete `~/.cache/autodrafter-chunk-sync` on the runner. The next run reinstalls and rebuilds (about 5 minutes longer once). The Rust version is otherwise frozen at whatever the first run installed.

## Keeping in step with MoreInLaw - Offline

`webrtc/code-chunker` is a copy of the chunker in MoreInLaw - Offline's `mil-offline/src-tauri/build.rs`
(`chunk_source`, `code_before_tests`, `item_end`). When MoreInLaw - Offline changes its chunking, its
test blanking or its chunk JSON shape, port the change here and bump `FORMAT_VERSION` in
`code-chunker/src/lib.rs`. The helper should refuse a `format_version` it doesn't know.

`code-chunker/src/vectors.rs` also copies how MoreInLaw - Offline's `rag_source` (`semantic.rs`, `index.rs`,
`hash.rs`, `rag_parameters.rs`) turns chunks into vectors and writes the file. If any of those change
(including `CACHE_VERSION`), port it here; until then phones reject `chunk.bin` and embed on the
device instead, which is slow but correct.

When the port was last verified: with VD's own skip rules, this chunker produced a byte-identical
chunk file to VD's build script (sha256 `54d6bc12…e6f5`, 2026-10-06).

What the chunks leave out: the paywall crate (`src-rust/paywall/src`), and every test file.
