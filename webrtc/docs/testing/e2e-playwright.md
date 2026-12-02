# Browser tests (Playwright)

`e2e/probono-screening.spec.ts` drives the running dev app in a real browser: a client fills the
declaration and uploads a certificate, a lawyer approves it, the client sees it approved. It exists
because the Jest tests mock the upload, so a Cloud Storage bucket that refuses the page's address
(`net::ERR_FAILED` on the `PUT`) can only be caught by a real browser.

Local only. There is no CI job, because it needs the whole stack running.

## Setup (once)

```bash
npx playwright install chromium     # ~150 MB, into ~/.cache/ms-playwright
cp .env.e2e.example .env.e2e        # then fill it in; the file is gitignored
```

`.env.e2e` needs the secret keys of a client and a lawyer that exist in your local database, and the
lawyer's `users.id`. The lawyer must be approved and hold an active badge. Locally that is lawyer 24;
lawyer 25 has no badge, so Approve is refused.

`E2E_BASE_URL` must be an address you open the app on **and** one the buckets allow in CORS
(see below).

## Run

```bash
npm run dev                          # in another terminal
npm run e2e                          # real upload to Cloud Storage
E2E_MOCK_STORAGE=1 npm run e2e       # fake the upload: offline, but skips the CORS check
npx playwright show-report           # after a failure: screenshot and trace
```

The seven tests run in order. Tests 2 to 4 share one submission (submit, approve, see approved) and
tests 5 to 7 share a second (submit, deny, see rejected), so a failure makes the later tests in its
group fail too. Look at the first failure.

## What a run leaves behind

- Two screening submissions for the test client, one approved and one rejected, each carrying the
  note `e2e-<timestamp>` from the client's form.
- One pro-bono code for the lawyer, with the note `e2e`. A lawyer may hold 10 unused codes and
  60 a year; after about 60 runs in a year the approve test fails with `PROBONO_LIMIT_REACHED`.
  Local reset:
  `DELETE FROM pro_bono_codes WHERE lawyer_id = <id> AND description = 'e2e';`
- Two small PNGs per real-upload run in `autodrafter-documents/pro-bono-uploads/<client id>/`.

## When it fails

| Message | Cause |
|---|---|
| `Missing E2E_… in webrtc/.env.e2e` | The setting is absent or empty. |
| Connection refused on `/login` | `npm run dev` is not running. |
| `Upload to … failed (net::ERR_FAILED). Usually the bucket's CORS does not list <origin>` | The bucket's CORS lacks `E2E_BASE_URL`'s origin. Add it: read the config with `gcloud storage buckets describe gs://<bucket> --format="json(cors_config)"`, add the origin, apply with `gcloud storage buckets update gs://<bucket> --cors-file=<file>`. Do this for each upload bucket (`autodrafter-documents`, `-identity`, `-media`, and the messaging bucket). |
| Alert `LAWYER_NOT_BADGED` or `PROBONO_CODES_DISABLED` on Approve | The lawyer has no badge, or `PROBONO_CODE_HMAC_KEY` is unset on the backend. |
| `PROBONO_LIMIT_REACHED` | See the yearly cap above. |

## Video-call network lab

Calls between participants on different kinds of networks (home routers, strict NAT, UDP blocked,
443-only, bad connections) have their own lab and config: see [netlab.md](netlab.md).
