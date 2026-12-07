We have Certificate of Indigency Screening already implemented in MoreInLaw - Online.
I now need to implement a new screening feature: "Affidavit of Lawyer," which is
Step 2 of the existing Lawyer Signup wizard in signup.tsx.

Constraint — AI/Intelligence Rule:
Anything requiring intelligence — OCR, text classification, format compliance 
scoring, or document generation — must use the same local Gemma model already 
integrated for Certificate of Indigency screening. No other AI model or 
external AI API is to be introduced.

Context — Affidavit of Lawyer Document Format:
The generated affidavit follows a standardized MoreInLaw - Online template. It contains:
  - Opening declaration: "I, [FULL NAME], of legal age, a citizen of [COUNTRY], 
    with address at [ADDRESS], after being duly sworn according to law, 
    hereby declare:"
  - Clause 1: Identity statement with an embedded image of the Lawyer ID card
    (e.g. Law Society of Kenya Membership Card, IBP ID, etc.)
  - Clause 2: Active standing declaration referencing [LAWYER REGISTRY WEBSITE]
  - Clause 3: Purpose of the affidavit for cross-border/international use
  - Clause 4: Oath of truth declaration
  - Closing: "IN WITNESS WHEREOF, I sign this Affidavit on [DATE] at 
    [CITY/STATE/PROVINCE], [COUNTRY]."
  - Signature block: [FULL NAME], Affiant
  - Notary block: SUBSCRIBED AND SWORN + NOTARY PUBLIC

  The Lawyer ID card photo is embedded as an image inside Clause 1 of the 
  affidavit. It is NOT a separate upload — it is part of the document itself.
  The headshot/profile photo must be extracted from this embedded ID card image.

Context — Full Lawyer Signup Wizard (already implemented except Steps 2-3):
The wizard is a single standardized flow in signup.tsx:

  Step 1 — credsVerification.tsx
    Lawyer enters their name. Minimal validation (name not blank).

  Step 2 — Affidavit of Lawyer (TO BE IMPLEMENTED — this task)
    Modal form collects 5 required fields:
      1. Full Name
      2. Country
      3. Address
      4. Lawyer's ID card image (IBP ID for Philippine lawyers;
         Law Society card for Kenyan lawyers; etc.)
      5. Lawyer Registry Website
    Gemma generates a standardized Affidavit of Lawyer PDF from these inputs,
    with the Lawyer ID card image embedded inside Clause 1 of the document.
    Lawyer is given the option to download or print the generated PDF
    directly from MoreInLaw - Online.
    Lawyer then processes the document offline:
      print → sign → notarize → apostille
    After offline processing, lawyer uploads ONE document:
      The signed, notarized, apostilled affidavit file (PDF or DOCX).
      The Lawyer ID card is already embedded inside this document —
      no separate ID upload is required.

  Step 3 — Screening (TO BE IMPLEMENTED — this task)
    a. ID Photo Extraction
       Detect and locate the Lawyer ID card image embedded in Clause 1
       of the uploaded affidavit.
       Crop the headshot/face from the ID card image.
       This cropped headshot becomes the lawyer's official profile picture
       on MoreInLaw - Online — uniform and consistent across all accounts.
       Use image processing to extract the face region from the ID card.
       Tool for extraction TBD — flag options: face-api.js (already 
       available in the app), Rust backend, or Gemma.

       RESOLVED (not via cropping from the embedded affidavit image): the
       shipped flow sidesteps this "TBD" entirely. The lawyer separately
       uploads their ID card image as a standalone reference photo
       (`useIdState.formData.id`), and a liveness-checked selfie is
       captured during affidavit upload (`affidavitGeneration.tsx`'s
       "liveness" phase). `faceVerification.tsx` (signup Step 4) compares
       the two client-side via face-api.js (`Utils/FaceMatch.ts`,
       `verifyFaces()`, distance threshold < 0.5) — Gemma is never used
       for face/photo extraction, only for OCR + compliance scoring of
       the affidavit text (see `affidavit_inference.rs`).

    b. OCR text extraction via Gemma
       Extract all text content from the uploaded affidavit.

    c. Format compliance classification via Gemma
       Score extracted text against the expected MoreInLaw - Online affidavit 
       format — verify all required clauses and fields are present.
       Define: compliance threshold, required fields presence check,
       output format (numeric score? pass/fail? structured JSON?),
       and failure handling.

    d. High compliance → proceed to Step 4
       Low compliance → reject, notify lawyer, allow retry

  Step 4 — faceVerification.tsx (already implemented)
    face-api.js (TinyFaceDetector + FaceLandmark68 + FaceExpression models).
    3 random liveness challenges: smile, look_left, look_right,
    raise_eyebrows, look_up. Must pass all 3 within 1s debounce each.
    5-second countdown → auto-capture via react-camera-pro.
    verifyFaces() compares live capture vs extracted ID headshot from Step 3.
    Face descriptor distance must be < 0.5 to pass.

  Step 5 — generateKey.tsx (already implemented)
    Generate Nostr nsec/npub via nostr-tools.
    Upload extracted headshot as profile photo to S3 via presigned URL
    (POST /api/upload).
    Register via POST /api/signup with { npub, is_lawyer: true, login }, where
    `login` is the key's signed login challenge (the body a login posts: npub,
    signature, event). The server creates an account, or makes a client an
    applicant, only with it; without it a post for an account that already
    exists is answered but changes nothing, because older phone builds resend
    their signup on every verification submission.
    Publish Nostr kind:0 metadata to relays.
    Display nsec/npub with copy button + ⚠️ save warning.

    SUPERSEDED — badge issuance: this step originally proposed a
    client-callable `POST /api/badge` creating a kind-10777 event at signup
    time. That never shipped this way. What actually shipped instead:
    badges use kind **30777** (addressable/parameterized-replaceable), are
    issued **server-side only** from the `approve_lawyer()` chokepoint
    (`api/lawyer_onboarding.rs`) via `services/nostr_badge.rs`, and only
    fire once Super Admin or a Paralegal approves the lawyer — not at
    signup. There is no client-callable signing endpoint. See root
    `../badges/lawyer-badge-architecture.md` and `CLAUDE.md`'s "Account Badges"
    section for the current design.

Based on this, do the following:
1. Confirm your understanding of the full wizard flow and flag ambiguities,
   especially:
   - What image processing approach should be used to detect and crop
     the headshot from the embedded Lawyer ID card inside the affidavit —
     face-api.js (already available), Rust backend, or Gemma?
   - Should the Gemma-generated affidavit skip OCR in Step 3b since the 
     content is already structured, or still go through the full pipeline
     for consistency and tamper detection on the returned upload?
   - What should Gemma's compliance output format be — numeric score,
     pass/fail label, or structured JSON?
2. Propose a plan/task breakdown mirroring how Certificate of Indigency 
   was structured.
3. List new files to create and existing files to modify, with reasons.
4. Identify the riskiest or most technically uncertain part of this feature.