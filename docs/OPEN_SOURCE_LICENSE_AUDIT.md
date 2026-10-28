# Open-sourcing MoreInLaw: licences and legal risk

Ticket [#354](https://github.com/main-dev-gh/MIL-Online/issues/354). Audited 9 October 2026 for
MoreInLaw Online (web app, this repository) and MoreInLaw Offline (mobile app, MoreInLaw - Offline).
For the team and the web developers. Not legal advice.

**The question:** if we publish both apps' code under the MIT licence, what could make us legally
responsible, and what do we fix before we do?

## TL;DR

- **Licences are not the problem.** Nearly everything both apps use is permissive (MIT, Apache,
  BSD and similar), so MIT for our own code works. One part conflicts: the web server's rate
  limiter is GPL-3.0 and must be swapped for an MIT one that is already in the code. The rest
  only needs notices shown, which a licences page does. The mobile app has that page; the web
  app does not yet.
- **The real risk is what sits inside the repositories.** Both histories hold things that must
  never be public:
  - **Web:** copies of the live database (131 real users, affidavits, chats, payments, ID
    records), working keys and passwords, and lawyers' secret keys.
  - **Mobile:** a real court filing, a token, old signing keys with their passwords,
    and about 550 photos that look like real people's papers.
- **So do not make either existing repository public.** Publish two new repositories that start
  from the cleaned current code, with no old history, and change every key and password found,
  even ones deleted long ago.
- **One copy may already be out.** A 16 September commit message says the mobile code was pushed
  to a public test mirror on the Nostr git network (`vd-test`). The court filing was in it.
  Find and delete that mirror first.
- **MIT protects us as authors, not as a service.** Its "AS IS" clause covers people who take
  our code. It does not cover our users' data or how we run the apps; data-protection duties
  stay.

![What must be fixed before going public, and where](open-source-audit-venn.svg)

## Must fix before going public

### Both apps

| What | Where | Fix |
|---|---|---|
| Real people's data and secrets in git history | Both repositories, many branches | Publish new repositories with no old history. Cleaning this one is not enough: GitHub keeps pull request refs and forks. |
| Keys and passwords found in history | Listed below | Change every one, even if deleted later. Assume each is known. |
| Database passwords | Both histories | Change the database passwords. |

### Web app (MoreInLaw Online)

| What | Where | Fix |
|---|---|---|
| Database copies with 131 real users, 157 affidavits, chats, payment history, ID-card and selfie records, and 186 embedded photos | 9 dump files tracked on `main`: 5 `*.dump` at the root and in `db_backups/`, and `webrtc/db/dump.sql` with its `.bak`, `.clean` and `.new` copies; more in history | Remove from git; add `*.dump`, `db_backups/`, `pgdata*/` to `.gitignore`; stop CI loading `dump.sql` as test data (`.github/workflows/ci.yaml`, line 479) and give it made-up data instead. |
| AWS access keys, BTCPay and Alby keys, `JWT_SECRET`, `AUTODRAFTER_SECRET`, a database password, local TLS keys | `.env` in history, copied into `webrtc/docs/COMPLETE_SETUP_GUIDE.md` and `docs/payments/PAYWALL_SETUP.md` | Rotate all of them; remove the copies from the docs. |
| Nostr secret keys of approved accounts, four of them lawyers | `webrtc/docs/nostr/NOSTR_INTEGRATIONS.md` (4 now), `NostrUtils.ts` history (2) | Replace those accounts' keys; remove them from the docs. |
| An official certificate naming private people, with family and medical details, signature and seals | `docs/features/certificate-of-indigency/coi-input-samples/` (3 images) | Remove; use a blank or made-up sample. |
| A photo of an identifiable person with a joke caption | `webrtc/src/assets/misc/Bayan.jpg` | Remove, or get that person's written consent. |
| A complaint PDF, crime-sample photos, a TV audio clip | History only | Gone with the new repository. |
| MaxMind GeoLite2 database | `webrtc/src-rust/data/GeoLite2-Country.mmdb` (history only) | **Done 2026-10-15:** removed; nothing read it since the lawyer sort moved to browser geolocation. Still in history, which the fresh repository leaves behind. |
| GPL-3.0 rate limiter `actix-governor` 0.5.0 | `webrtc/src-rust/src/main.rs` (line 3, limiters at lines 467 to 507) | Replace with `governor` 0.6.3 (MIT), already in the dependency tree. GPL would make every built server GPL, not MIT. |

### Mobile app (MoreInLaw Offline)

| What | Where | Fix |
|---|---|---|
| A real court filing | `mil-offline/public/image_ocr.jpeg` in 51 branches, tag v0.9.0 and its release APK | Already deleted from the current code. Gone with the new repository; rebuild the v0.9.0 release file. |
| Possible public copy of that history | `vd-test`, `vd-teammate-c-test`, `teammate-c-vd` on the Nostr git (GRASP) servers | Check and delete. |
| A Hugging Face token | Branch `gemma2-candle-tauri-desktop` | Revoke it. |
| Old Android signing keys with plain-text passwords | 28 keystore files in history; passwords also in two commit messages | Treat those keys as burned. The current release key was never committed. |
| About 550 photos that look like real cheques, messages, land titles and accident reports, plus models trained on them | Branch `MIL-OfflineFedratingLearning` | Gone with the new repository. |
| YOLOv8 model files | History (8 files) | AGPL-3.0, which conflicts with MIT. Gone with the new repository. |

## Licences in detail

### Web app

- **Our own code:** no `LICENSE` file yet; `package.json` is private with no licence field.
  Add the MIT `LICENSE` and the `license` fields.
- **Rust server:** 560 third-party crates, all with a declared licence. 312 are MIT or Apache,
  124 MIT, 30 Apache, the rest other permissive licences.
  - `actix-governor`: GPL-3.0, swap it (above).
  - `cssparser`, `cssparser-macros`, `selectors`, `dtoa-short`: Mozilla Public License (MPL)
    2.0, through `scraper`. This is fine while unmodified; show where their source is.
  - `webpki-roots`: CDLA-Permissive-2.0. `hex_lit`: MITNFA. Both permissive.
- **Code sent to browsers:** `mls-wasm` (MIT, 186 crates; 3 MPL-2.0 `hpke-rs` parts), plus 422
  npm packages: 373 MIT, 18 ISC, 8 Apache, 7 BSD and a few others.
  - Dual licences, take the permissive side: `jszip` (MIT), `dompurify` (Apache-2.0), `rgbcolor` (MIT).
  - Need visible credit: Font Awesome Free icons and `caniuse-lite` (CC BY 4.0); the
    `@fontsource` fonts (SIL Open Font License).
  - `@codesandbox/nodebox` is under a non-open "Sustainable Use License". It arrives through
    `@nostr-dev-kit/ndk`, but nothing imports it, so it is not in the bundle. Keep it out with
    an npm `overrides` entry.
- **Servers it runs:** PostgreSQL, coturn, Caddy, Node.js and Debian are all permissive open
  source. No AI service is called and no AI model is shipped.

### Mobile app

- **Our own code:** MIT, "Copyright (c) 2024-2026 The MoreInLaw Authors".
- **What ships:** 774 parts on Android and 694 on iPhone, all permissive. Every one is listed
  with its full licence under Settings > Open-source licenses, and a CI check fails the build
  when a new part ships unlisted (MoreInLaw - Offline branch `feat/open-source-licenses`).
  - One part offers GPL as an option (`jszip`); we take MIT.
  - Eight small Rust parts are MPL-2.0; the screen shows where their source is.
  - The fonts are SIL Open Font License, the AI models Apache 2.0, and the Android robot
    artwork CC BY 3.0, credited on screen.

## If something goes wrong, are we liable?

- **For the code we publish:** MIT says it comes "AS IS" and that the authors are not liable
  for any claim. That protects us against people who take and use our code, as far as local
  law allows.
- **Not covered:** how we run the apps, and our users' data. Publishing personal data by
  mistake, such as the database copies or the certificate above, would breach data-protection
  law, which is why the history must not go public.
- **Other people's licences still bind us.** Shipping GPL or AGPL code inside an MIT release, or
  MaxMind's database, would breach their terms. The fixes above remove those.
- **Neither app has terms of use.** The mobile app already warns before a draft leaves it that
  the draft "has not been reviewed by a lawyer and is not legal advice".

## For the web developers: an Open-source licenses page

The mobile app already does this. Reuse its approach:

1. **List what reaches the browser:** the npm bundle, fonts, icons and `mls-wasm`. Listing the
   server's crates too is good practice.
2. **Generate the list, never type it.** Copy `mil-offline/scripts/generate-licenses.mjs`. It
   builds the bundle in memory with Vite to see exactly which packages ship, reads each
   package's licence files, and writes one JSON file the page loads.
3. **Show** our MIT licence first. Then each part with its name, version, licence and full
   text, the CC BY credits for Font Awesome and `caniuse-lite`, and the source links for MPL
   parts.
4. **Put it at `/licenses`**, linked from the footer next to Status.
5. **Add the generator's `--check` to CI**, so a new dependency cannot ship unlisted.

## Decisions

**Settled:** both apps' code is released under MIT, and both use the MoreInLaw name and logo.

**Open:**

1. Publish both apps as **new repositories without the old history** (recommended), rather than
   opening the existing ones.
2. Do the apps need **terms of use** before release?

## Sources

- [The MIT License](https://opensource.org/license/mit)
- [GNU GPL 3.0, section 6](https://www.gnu.org/licenses/gpl-3.0.html#section6) (shipping built code means sharing its source under the GPL)
- [Mozilla Public License 2.0, section 3.2](https://www.mozilla.org/en-US/MPL/2.0/#distribution-of-executable-form)
- [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/) and [Font Awesome Free licence](https://fontawesome.com/license/free)
- [MaxMind GeoLite2 licence](https://www.maxmind.com/en/geolite2/eula), sections 3, 6.1 and 6.3
- [GitHub: removing sensitive data](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) (why a cleaned repository can still leak through forks and pull request refs)
