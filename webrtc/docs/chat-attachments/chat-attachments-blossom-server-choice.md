# Whose Server Holds the Document?

*Feasibility assessment · Chat file attachments (AD-101)*

We keep our own file server as the default, in the style of **Buzz by Block**, and add a
settings screen where users may nominate their own, in the style of **Primal** — each server
acting as a doorway to cloud storage its operator manages. This assesses that design.

## Verdict — feasible

**This works, and off-the-shelf software already does it.** A firm can run the standard free
file-server programme, point it at their own Google Cloud bucket, and it behaves exactly like
ours does. Both ends of the design — ours and theirs — are the same shape: a doorway in front
of cloud storage the operator manages.

An earlier version of this assessment argued the request was self-contradictory. That was
answering a different question, and it was wrong. The correction is set out below, along with
what genuinely still needs deciding.

### Correction — what an earlier version got wrong

We had read management's reference to Primal as a request to copy how Primal works
*internally*, and read "the cloud storage" as meaning one central bucket shared by everyone. On
those assumptions the request really was contradictory.

Neither assumption was right. Primal is being cited as a model for the **user experience** —
the settings screen where you nominate a server — not its plumbing. And the storage is managed
**per operator**: ours behind our server, the firm's behind theirs. Once that is clear the
contradiction disappears entirely, and the design becomes both coherent and unusually easy to
build.

---

## The three pieces, in plain terms

**The file server** — A doorway. When someone attaches a document to a chat, it is handed to
this doorway, which puts it into the storage behind it. The doorway never opens the document.

**The storage behind it** — A Google Cloud storage account. **Every doorway has one, and
whoever runs the doorway manages the storage behind it.** Ours sits behind our doorway. A
firm's sits behind theirs. This is the ordinary arrangement, not a special one.

**The seal** — Every attachment is sealed before it leaves the sender's device. Only the client
and their lawyer hold the key — not the doorway, not the storage, not us, and not the firm
running their own. Confidentiality never depends on who holds the file.

---

## The design, both ends

The two halves are symmetrical, and that symmetry is what makes this straightforward.

**Our doorway — the default.** Built into our own backend, Buzz-style. Every user gets this
without configuring anything. Our doorway puts files into our Google Cloud storage, where we
set retention, keep the records, and check that whoever asks for a file is actually part of
that conversation. The safe default — nobody has to understand any of this to use the product.

**A nominated doorway — the option.** Added per user in settings, Primal-style. A user runs the
standard file-server programme, points it at storage they control, and enters its address in
settings. Their own attachments then go through their doorway. This is nominated **per user**,
not per organisation — anyone may add one. Same shape as ours: they set their own retention and
keep their own records.

> **The good news: this needs no custom software.** The standard free file-server programme
> already supports Google Cloud storage. A firm sets three lines of configuration — the Google
> Cloud address, their bucket name, and their access key — and it works. We do not have to
> write, publish or support a special server for them. That is the single biggest change from
> the previous assessment, which concluded we would have to build one.

---

## What actually changes when a firm uses their own

Worth being precise, because most of it is a *transfer* of responsibility rather than a loss of
protection — and for a law firm, that transfer may be the point.

| | |
|---|---|
| Only the client and their lawyer can read the file | **Unchanged** |
| Retention and deletion rules | Now the firm's to set |
| Records of what was stored and destroyed | Now the firm's to keep |
| Checking the requester is part of the conversation | **Not enforced** on their doorway |
| Keeping the files available | Now the firm's responsibility |
| Documents held in infrastructure the firm controls | Gained |

The first four rows are governance moving from us to the firm. A practice that wants its client
files in its own cloud account, under its own retention schedule, is not weakening anything —
it is exercising control it arguably ought to have. **The fourth row is the real exception**:
the standard programme has no way to check that whoever asks for a file belongs to that
conversation. Anyone who learns a file's reference could fetch it from their doorway. It would
still be sealed and unreadable, but the extra barrier we provide is simply not there.

---

## What genuinely still needs care

**A document is a rendezvous between two people.** A profile picture is one-to-many and
forgiving. A chat attachment must be retrievable by one specific counterparty, possibly weeks
later, possibly against a deadline. If a firm's doorway is switched off or unreachable, the
other side simply cannot open the document — and the sender is never told. The standard fix is
mirroring: send a copy to a second doorway as well. It should be on by default, with ours as
the backup, rather than left for a firm to discover.

**Three settings in the standard programme would quietly break things.** Each is a default or
an easy mistake, and each fails silently — the sender sees a successful upload either way.

- **Out of the box it deletes files after a week** of not being opened. A contract sent to a
  lawyer on leave would be gone when they returned. Sensible for a photo host, which is what it
  was written for; wrong for legal documents.
- **Its file-type filter would reject our sealed documents** if a firm tightens it to "images
  only", which looks like sensible hardening.
- **Its image-optimisation feature would corrupt a sealed file** beyond recovery. It is off by
  default and our app never asks for it, but it is one checkbox away.

All three are avoidable with a short setup guide. None is a reason not to proceed — but
shipping without that guide would be.

### Decided — any user may nominate a server, which makes mirroring compulsory

Management has settled this: the setting is open to everyone, not restricted to verified firms.
We had recommended firms only, on the grounds that the benefits are theirs while the risks land
elsewhere. That recommendation is closed; what follows is how to make the wider scope safe.

**Mirroring every attachment to our doorway stops being optional and becomes part of the
feature.** This is the single change that absorbs the risk: if an individual client nominates a
home server that is switched off when their lawyer opens the chat, the lawyer still gets the
document from our copy. Without mandatory mirroring, "any user" means any client can silently
strand their own lawyer's evidence. With it, a broken server is an inconvenience to the person
who chose it and invisible to everyone else.

Two smaller safeguards follow from the same decision: **check the server actually works when it
is added** — a real upload-and-fetch round trip, not just a syntax check — and **fall back to
our doorway automatically** when a send fails, rather than showing an error to someone who may
not know what a server is.

---

## Weighing it up

**In favour**

- **It answers "are we locked in?"** *(Real)* — Firms are rightly wary of platforms holding
  their files hostage. Being able to point at this reassures them, and most will never switch
  it on.
- **Genuine control for firms that need it** *(Real)* — Their documents, their cloud account,
  their retention schedule, their audit records. For a practice with its own governance
  obligations this is substantive, not cosmetic.
- **No custom software required** *(Real)* — The standard programme already speaks to Google
  Cloud storage. This is configuration and a settings screen, not a new product.
- **It matches what this audience expects** *(Moderate)* — Users of apps like Primal expect to
  configure their own servers, exactly as they configure relays. The affordance is familiar.

**Against**

- **Availability becomes someone else's problem** *(Significant)* — A nominated doorway going
  down means the counterparty cannot open a document, silently. Now that any user may nominate
  one, mandatory mirroring to our doorway is the mitigation — and it must ship with the
  feature, not after it.
- **The conversation check does not travel** *(Moderate)* — Files on a nominated doorway are
  fetchable by anyone holding the reference. Sealed, so not readable — but a protection we
  offer is absent there.
- **Support we cannot really provide** *(Moderate)* — "My server isn't working" becomes our
  ticket, on equipment we cannot see.
- **Twice the work, in two apps** *(Moderate)* — Website and mobile both need it, and mobile
  has no concept of file servers today.
- **The settings screen promises the opposite** *(Minor)* — It currently says the server choice
  does not affect file submissions. That copy has to change.

---

## Recommendation

**Build it — our doorway first, the settings screen second, in that order and in the same
release cycle rather than the same week.** Attachments do not work at all yet; getting them
working through our own doorway is what unblocks users. The settings screen is a contained
addition on top, not a rebuild.

- **Ship our doorway first.** Everyone gets working attachments, and it is the default nobody
  has to think about. This is the part people are actually waiting for.
- **Then add the settings screen**, modelled on Primal's — nominate a server, see which is in
  use, restore the default. The place where a file's destination is decided is a single point
  in the code, so this is a small change once the first part exists.
- **Mirror to our doorway — always, not by default.** Now that any user may nominate a server,
  this is what turns the availability problem from a silent failure into a non-event. It
  should not be a checkbox someone can clear. **Decided: our doorway pulls the copy after the
  fact**, rather than the sender's device uploading twice.
- **Verify a server when it is added — from our side, not the user's device.** A real fetch
  rehearsal run by our own servers, plus a refusal of non-HTTPS addresses, which browsers block
  outright. Catch the broken server in settings, not in the middle of a conversation.
- **Guard against being pointed somewhere we should not go.** Now that our servers fetch
  addresses users supply, that needs the same protection the standard software already has,
  before this ships.
- **Publish a one-page setup guide** covering the three settings above. Without it, anyone
  following the programme's defaults loses documents within a week — and with the setting open
  to every user, that now includes people with no idea they have configured a retention policy.

---

## Decisions

### Settled — who may nominate a server

**Any user.** Not restricted to verified firms. Our recommendation had been the narrower scope;
management has chosen the wider one, and the design above absorbs it through compulsory
mirroring, add-time verification, and automatic fallback.

### Settled — cloud storage is a delivery route, not a filing cabinet

The durable copy of an attachment is the one on the recipient's own computer. Our storage
exists to carry the file from one person to the other, and to hold a short-lived safety net in
case something goes wrong. It is not where documents are meant to live.

This makes the rest of the design click into place. A short active window is not stingy — it is
the delivery window. Clearing files from our storage is not data loss, because the copy that
matters is already on someone's machine. Both follow naturally once the cloud is understood as
the post, not the archive.

> **One correction: the nominated server does store the file, briefly.** A file server
> necessarily holds the file for as long as it can hand it over — that is what makes it a
> server rather than a pipe. So a nominated doorway does keep a copy during delivery; it simply
> should not keep one for long. The distinction that matters is *how long*, not *whether*. Left
> at its defaults the standard programme keeps a copy for a week and then discards it, which
> happens to line up with a delivery window — but that is coincidence, not design, and worth
> setting deliberately.

### Settled — the file lifecycle

Attachments become unavailable after their active window and show as such in the app. They are
not destroyed at that point: they sit recoverable for **six months**, so a user can ask to have
a file restored after an accidental deletion, before it is permanently erased. This also lets
someone clear their material from our storage while keeping their own copy on their device.

This is a good design — a hidden-then-erased model with a generous grace period is exactly what
a records-retention policy ought to look like. One mechanism has to change, and two
consequences are worth knowing.

**The mechanism has to be ours, not Google's.** Google Cloud has a built-in "soft delete"
feature, and it is the obvious thing to reach for. It cannot do this: its recovery window can
only be set between 7 and 90 days, so six months is not available. Google's own documentation
also states that lifecycle rules cannot permanently remove soft-deleted objects — so the
automatic erasure at the end would not work either.

The fix is straightforward and gives a better result. Rather than deleting the file in Google
Cloud and relying on their recovery feature, **we keep the file and mark it withdrawn in our own
records**. The app then refuses to serve it and shows it as unavailable, which is what the user
sees. At six months, the file is genuinely erased.

Restoration becomes **instant and self-service** — undoing a mark in our records, not a recovery
operation on cloud storage. A user who deletes something by mistake can put it back themselves,
in one click, without raising a ticket. We would only involve IT for unusual cases. The
six-month hold already on our storage then does useful work: it makes it impossible for anyone,
including us, to erase a file early by mistake. It stops being an obstacle to the deletion
feature and becomes the thing that guarantees the recovery window.

**Two consequences worth knowing:**

- **IT can reopen a file, but cannot send it.** Only the two people in a conversation can put
  anything into it — that is the whole point of the sealing. IT is not a participant, holds no
  key, and cannot place a message in someone else's conversation. So restoration has exactly
  one shape: IT reopens the file, and the original participants download it again from the
  message it arrived in. That is simple and quick — flipping a switch in our records, not
  moving any data — but it needs to be described that way, or IT will be asked to do something
  impossible.
- **Reopening a file does not always mean the user can read it.** Attachments are sealed with
  keys held on the participants' own devices. Someone who lost their device or reinstalled
  without their keys gets back a file nobody can open — the bytes return, the ability to read
  them does not. This is the correct trade for a confidential system, not something to fix. The
  promise should be worded as "we can reopen your file", never "we can recover your documents."
- **"Removing all trace" takes six months, not immediately.** Marking a file withdrawn hides it
  from the app, but the file itself remains in our storage for the full six months, as do the
  access records. Only the erasure at the end genuinely removes it. That is the right
  behaviour — it is what makes accidental-deletion recovery possible at all — but the wording
  users see should say so. "Deleted" should not imply "gone" when it means "hidden now, erased
  in six months."

> **The biggest risk in this design: the recipient may never actually keep a copy.** The whole
> model rests on the durable copy being on the recipient's computer. But nothing currently makes
> that happen. Someone who opens a chat, glances at an attached photograph or contract, and
> moves on has looked at the file without saving it. Seven days later it is unavailable, and
> they must ask IT to reopen it — for a document they may not realise they never kept. Most
> people reasonably assume a messaging app keeps what was sent to them. Here it would not.
>
> Two ways to close it, and they are complementary: **make keeping the file the obvious path** —
> a clear save action, and a visible marker on attachments the recipient has not yet saved — and
> **warn before the window closes**, rather than letting a file go quiet without notice. Neither
> is difficult; both need deciding now, because they shape the attachment interface rather than
> being added to it later.

A short active window still needs a gentle reopen path: a lawyer returning from a fortnight's
leave will find their client's attachments showing as unavailable. Nothing is lost, but it sits
on a critical path — so reopening should be one click by either participant, with IT involved
only in unusual cases.

---

## Does the lifecycle apply to nominated servers?

Short answer: **yes — and it already does, without needing anything further built.** But the
reason is worth getting right, because it is not the one that has been assumed.

**The compulsory mirror is what makes the promise keepable.** Every attachment is copied to our
doorway regardless of which server the user nominated — that was settled when the setting was
opened to any user. That copy sits in our Google Cloud storage, under our lifecycle: withdrawn
when its window passes, restorable for six months, then erased. So the guarantee holds for
everyone, whatever server they chose. We do not need their server to write into our storage for
the lifecycle to apply — **we already have our own copy**. That is the cleanest version of this
design, and it follows from decisions already made rather than requiring new ones.

**What we cannot control is their copy.** Whoever runs a nominated doorway sets their own rules
for the copy that sits behind it. If they run the standard programme at its defaults, their copy
disappears after a week with no recovery — while ours persists under the six-month lifecycle.
The two copies simply have different fates, and only ours is one we can promise anything about.
For most purposes that is fine. It does mean "delete my file" cannot mean "delete every copy
everywhere" — we can withdraw and erase ours on schedule, and ask their server to delete its
copy, but we cannot verify that it did.

---

## How the mirror actually works, and how we know it will

Two things settled since the previous section was written. Both are decisions, not open
questions any more.

### Settled — mirroring instead of direct storage access

Management is satisfied with the copy model above and does not need the nominated server to
write into our storage itself. The routes explored later in this document (see "The routes we
are not taking") are kept for the record, but they are no longer live questions. **Mirroring is
the architecture.**

### Settled — the mirror pulls, it does not push

Two ways exist to get the second copy: the sender's device could upload to both destinations
itself, or our doorway could reach out and fetch the file from the nominated server after the
fact. We had recommended the first, on reachability grounds. **Management has chosen the
second** — our doorway fetches from the nominated server, which is the standard meaning of
"mirror" in this protocol.

This halves the data the sender's device has to push, which is the real advantage. The trade is
that it now matters, in a way it previously did not, whether **our servers** can reach the
**nominated server** — not whether the sender's own browser can, which is a different and
generally easier question.

### Checking a nominated server actually works, before we rely on it

A ping does not answer this. A ping only tells you whether *the device adding the server* can
reach it — and the fetch that matters happens later, from our infrastructure, over a completely
different network path. A home server can be perfectly reachable from someone's own laptop and
invisible to us. So the test has to be run from the same place the real fetch will run from: our
side, not theirs.

The reliable version is a small rehearsal of the real thing, at the moment a server is added:
the device uploads a harmless test file to the nominated server, and then asks **our doorway**
to fetch that exact file back, the same way it will for a real attachment. If that succeeds, we
know — not assume — that the path works end to end. If it fails, we say so immediately, while
the user is still in settings, rather than the first time someone sends them something that
matters.

> **Passing today does not mean working next week.** A home connection can change its address,
> or the machine can simply be off, days after this check succeeds. That is not a flaw in the
> check — it is a property of relying on equipment we do not run — but it means the check alone
> is not the whole answer. Two further behaviours are needed for a message that arrives when the
> fetch fails: **try again automatically** before giving up — a closed laptop or a slow
> connection is often a temporary condition, not a permanent one — and **never hold the message
> up waiting for it** — the sender's part is done once their upload succeeds; a failed fetch on
> our end should be logged and retried quietly, not surfaced as if the send itself had failed.

> **One new question this creates: what does the recipient see in the gap?** Because the second
> copy now arrives *after* the send rather than alongside it, there is a short window where only
> the nominated server has the file. If a recipient tries to open the attachment during that
> window, and the fetch to bring it into our storage is still retrying, what should happen —
> wait, try the nominated server directly, or show a brief "still arriving" state? This did not
> exist as a question when both copies were meant to land at the same time, and it needs an
> answer before this ships.

> **Fetching whatever a user points us at needs its own guardrail.** Our doorway will now make
> outgoing requests to addresses that ordinary users supply. Left unguarded, that is an
> invitation to point us at somewhere we should not be able to reach — our own internal systems,
> for instance — and see what comes back. This needs to be closed before the feature ships, not
> treated as a nice-to-have; the standard software already does this correctly, and ours should
> follow the same pattern.

---

## The routes we are not taking, kept for the record

Before mirroring was settled on, we looked at what it would take for a nominated server to write
into our storage directly. Management has since chosen mirroring instead, so nothing below is
being built — it is kept here so the reasoning is not lost, and in case the decision is ever
revisited. **One further detail would have settled it either way: a nominated server is per
user, not per firm.**

A server can reach our storage in exactly one of two ways. Either it holds a key, or it asks us
for permission each time. Everything below is a variation on those two.

### Giving each user a key

The appeal is that the standard programme works unmodified — it already accepts an address, a
storage area and a key. Nothing to build.

The catch is downloads. To hand a file back, their server needs read access, and read access
covers the whole storage area. Because files are filed under their own fingerprint rather than
under whose they are, there is no way to fence one user off from another's. So **every user who
nominates a server could list and download every other user's attachments**. Sealed, therefore
unreadable — but not a sentence we want to have to say.

There is a refinement that removes it: give them a key that can only *add* files, never read or
change them, and have downloads redirect back to our doorway, where our own checks apply. Their
server writes into our storage; it never holds read access at all. Genuinely neat, and worth
remembering.

**But per user, the arithmetic defeats it.** Both key-based approaches need a credential issued
per operator. For a handful of firms that is a few onboarding steps. Per user it means thousands
of keys that must be created, stored, rotated, and revoked when someone leaves or their machine
is compromised. That is no longer configuration — it is a credential-management system we would
be signing up to build and run, with every key a live path into our storage. It is also the sort
of thing that becomes an incident years later, when nobody remembers who holds which key. Giving
each user their own separate storage area fares worse still: each one needs its own retention
and deletion rules applied and kept in step. **So with a per-user server, handing out keys is
not merely risky — it does not work.**

### What does work: asking permission each time

The alternative holds no standing keys anywhere. Their server asks our system for permission to
place one specific file, we grant it for that file for a few minutes, and the permission
expires. Nothing is issued in advance and nothing outlives the upload, so it scales to any
number of users without provisioning anything.

This needs software we publish, because no off-the-shelf server knows how to ask. That is a
smaller undertaking than it sounds, because we are already building it: our own doorway is
being written now; letting it run in a second mode — asking a parent system for permission
instead of holding the keys itself — is an addition to work already underway, not a new
product. It also gives a far better support story: "run our container" rather than "configure
this third-party program correctly, and mind these three settings."

> **The question worth putting back to management:** at per-user scale, what does the
> nominated server writing into our storage actually buy, compared with us keeping our own
> copy? It is not control of the data — the files sit in our storage under our rules either
> way. It is not the retention and recovery behaviour — the copy already delivers that for
> everyone. As far as we can tell the two arrangements differ only in shape: in one the user's
> server is a funnel into our storage, in the other it is a fork alongside it. What the user
> sees is identical. If there is a reason we are not seeing — an audit obligation, something
> contractual — it would change the recommendation, and it is worth surfacing now rather than
> after the work starts.

**Recommendation: ship the copy model now.** It already delivers everything being asked for —
files in our storage, our retention, our recovery, working for every user — with no new
software and no keys handed out. If management still wants the funnel afterwards, add the "ask
permission" mode to our own server as a follow-up. It is the only form that works per user, and
because it extends work already in progress it stays a contained addition rather than a
rebuild.

---

## What changes if it is not actually "any user"

Everything above rules out handing out keys because the setting is open to **every account** —
clients included, with no vetting. That is a specific, narrow reason, and it stops applying the
moment the population of people allowed to nominate a server is small and known in advance.
Worth setting out plainly, since it is the one decision that would bring the key-based routes
back into contention.

| Population | Result |
|---|---|
| Every account, including clients — the current decision | Keys unworkable |
| Lawyer and paralegal accounts only | Keys workable, still an admin task |
| Approved firms only, one nomination per firm | Keys comfortable |

This is not about trusting one group more than another. It is about **how many credentials
would exist and who is responsible for each one.** A client account is opened by anyone with an
email address, with nothing to revoke if it is abandoned. A lawyer account is already tied to a
real, verified person in our system. A firm-level nomination would sit behind whatever the
platform later builds for firm administration — a natural place to put a "manages this firm's
storage" permission if that ever exists.

If nomination were restricted to lawyer and paralegal accounts, or further to one nomination per
verified firm, the number of credentials in existence stops scaling with the client base and
starts scaling with the number of practising lawyers or firms on the platform — a much smaller,
already-vetted, already-revocable population. At that scale, the write-only-key route (downloads
redirected back to us) becomes a reasonable thing to operate, and a firm genuinely gets its own
server writing into our storage, not a parallel copy. The cost is real, not a formality: someone
has to decide what "verified" means for this purpose, build whatever check enforces it, and take
on the ongoing work of issuing and retiring credentials as firms and lawyers come and go. That is
a standing operational commitment, not a one-time setting.

**What does not change:** narrowing who may nominate a server does not, by itself, bring back the
conversation-check on downloads, and it does not remove the need for compulsory mirroring or the
delivery-window warnings discussed above — those follow from a server being outside our direct
control at all, not from how many people can add one.

This is a separate decision from "any user may nominate a server," and can be made
independently. If the intent is genuinely to let every client point at their own infrastructure,
the copy model is the only workable answer and the recommendation above stands. If the intent
was closer to "let firms run their own storage," narrowing the population to verified lawyer or
firm accounts reopens direct access as a real option — at the cost of building and operating the
verification and credential lifecycle that makes it safe.

---

## Still open

- **How does the recipient end up with a durable copy?** The most consequential open question —
  the whole model depends on it. Our recommendation is an explicit save action plus a marker on
  unsaved attachments, rather than the app quietly keeping decrypted documents on the device,
  which would widen a known weakness in how we store things locally.
- **Is the conversation check acceptable to lose** for files held on a nominated doorway? We
  think yes — the file is sealed either way, so what is lost is a second barrier rather than
  confidentiality. But it should be a decision on the record, not something discovered later.
  This matters slightly more now the setting is open to everyone.
- **Should "delete" also ask the nominated server to delete its copy?** We can send the request;
  we cannot confirm it was honoured. Our recommendation is to send it anyway and word the
  confirmation carefully — "removed from our storage, and removal requested from yours."
- **What does a recipient see in the gap between send and mirror?** New as of the pull-mirroring
  decision — see "How the mirror actually works" above. Needs an answer before this ships, since
  it is a real user-facing state, not just an implementation detail.

---

## What we need from management

- **Note that "any user" is confirmed** — clients included, no vetting. This drove the mirroring
  and add-time-verification design above and rules out the key-based routes.
- **Reconsider "any user" only if there is a reason we are not seeing** for wanting a nominated
  server to write directly into our storage rather than being mirrored — otherwise the copy
  model already delivers the same outcome with far less operational cost.
- **Decide the send/mirror-gap UX** (see "Still open" above) before this ships.
- **Decide whether local retention should be a prompted save or silent caching** — the latter
  would widen an existing plaintext-storage gap on the web client.

---

## Technical appendix — for the engineering team

### Configuring blossom-server against GCS

`hzrd149/blossom-server` (Deno 2 + Hono + libSQL, MIT, Docker-ready) takes an arbitrary S3
endpoint, so GCS's S3-interoperability API works directly:

```yaml
storage:
  backend: s3
  s3:
    endpoint: https://storage.googleapis.com
    bucket: <firm-bucket>
    accessKey: "${GCS_HMAC_ACCESS_KEY}"
    secretKey: "${GCS_HMAC_SECRET}"
    region: auto
    # leave publicURL unset so GETs are proxied, not 302'd to a storage URL
  rules:
    - type: "application/octet-stream"   # our ciphertext uploads as this
      expiration: "10 years"             # NOT the 1-week default
upload:
  requireAuth: true
  maxSize: 26214400                      # 25 MB, matching our cap
media:  { enabled: false }               # BUD-05 rewrites bytes, destroys the AEAD
list:   { enabled: false }               # blob enumeration oracle
```

Its S3 client (`jsr:@bradenmacdonald/s3-lite-client`) defaults to path-style addressing and
signs with SigV4 over a computed payload hash — both of which are what the GCS XML API expects.
Its multipart threshold is 64 MB, comfortably above our 25 MB cap, so the one path most likely
to differ on GCS is never exercised.

### The three config traps, precisely

- **Retention is unaccessed-time pruning.** The example config's catch-all is `- type: "*"` with
  `expiration: 1 week`, documented as "how long a blob may go unaccessed before being pruned,"
  enforced by a prune loop. Set `rules: []` to disable pruning, or give
  `application/octet-stream` an explicit long-lived rule.
- **Rules double as the upload allowlist:** "when this list is non-empty, blobs whose MIME type
  matches no rule are rejected with 415." Our ciphertext is `application/octet-stream`.
- **`media.enabled` must stay false.** Note Primal's own uploader probes `HEAD /media` *first*
  and prefers it when present — do not copy that pattern into our client.

### Other compatibility notes

- Implements BUD-01 (range requests, ETag/304, CORS), 02, 04 (mirror, with SSRF protection), 05,
  06, 08, 09, 11. Zero-copy streaming uploads, content-addressed dedupe. No BUD-03 — correctly,
  that is a client concern.
- **No auth-on-GET.** There are `requireAuth` switches for upload, mirror, delete and list, but
  no download section — blobs are public by hash. This is why the conversation-membership check
  does not travel to a nominated doorway.
- `publicURL`, if set, makes `GET` 302-redirect to the object-storage URL. The redirect target
  must then serve `Access-Control-Allow-Origin: *` itself per BUD-01 — a common
  misconfiguration. Leave it unset.
- `requirePubkeyInRule` plus per-rule `pubkeys` gives a closed, invite-only server — unworkable
  as our multi-tenant default (static YAML vs. a live user base) but ideal for a single firm.
- Mirroring is BUD-04 `PUT /mirror`; the target server pulls the blob itself. Nothing requires
  the mirror token to be signed by the original uploader, so a recipient could also mirror for
  durability — permissive spec reading, not a documented use case.

### Decided: pull-based BUD-04 mirroring, verified at add-time

Management chose `PUT /mirror`-style pull mirroring over client dual-upload. Concretely:

- **Send path:** client uploads once to the nominated server (BUD-02 `PUT /upload`), gets a URL
  back, then sends that URL to *our* doorway's `PUT /mirror`, reusing the same signed
  upload-scoped kind-24242 token (the `x` tag already commits to the blob's hash, so our
  doorway can verify the fetched bytes match before writing to GCS). Our doorway is the BUD-04
  target; the nominated server is the source it pulls from.
- **Add-time verification, run server-side, not client-side:** a client-side ping or
  reachability check tells us nothing, because it tests the wrong network path — the real fetch
  runs from our infrastructure, not the user's browser. The correct check is our own backend
  performing a live `HEAD /upload` preflight against the nominated server, then a real
  `PUT /mirror` against a small disposable test blob the client uploads for this purpose. Gate
  saving the server in settings on this succeeding.
- **Ongoing resilience:** retry the real per-attachment mirror with backoff; never block message
  delivery on it (the sender's obligation ends at their own successful upload); log failures for
  later reconciliation rather than surfacing them as a send error.
- **SSRF protection is now mandatory, not optional** — our doorway is fetching user-supplied
  URLs by design. `blossom-server`'s own BUD-04 implementation already does this (per the
  compatibility notes above); replicate the same class of defence — reject loopback,
  link-local, and private-range targets, and refuse redirects to them — in our Actix mirror
  handler.
- **Open engineering question:** the delivery-then-fetch ordering creates a window between
  "sender uploaded" and "our copy exists." Decide what a recipient's client does if it requests
  the attachment inside that window — wait and poll, fall back to fetching the nominated
  server's URL directly (reintroducing the reachability problem for the recipient
  specifically), or show a transient "still arriving" state. This did not exist as a design
  question under client dual-upload, where both copies land atomically.

### Client work implied

- **Mandatory mirroring** (BUD-04 `PUT /mirror`) to our doorway on every send, given the "any
  user" scope. Build it as part of the send path, not a user-visible toggle. Mirror failures
  should be logged and retried, never surfaced as a send error.
- **Add-time server verification**: reject non-HTTPS (mixed content is a hard browser block),
  then do a real round trip — `HEAD /upload` preflight, small `PUT`, `GET` back, compare bytes —
  before accepting the server into the list.
- **Automatic fallback** to our doorway when an upload to the nominated server fails, so a
  non-technical user is never blocked by their own configuration.
- `getServers()` already exists and is user-editable via `Servers.tsx`; chat currently must
  *not* use it (house policy, and the on-screen copy says so). That policy and copy both change
  under this design.
- **Cross-user server discovery is new.** `fetchServers()` takes no pubkey — it only ever reads
  the logged-in user's own kind-10063. Reading a *peer's* list needs a new variant; the peer's
  pubkey is already to hand in `MlsChatSocket.peerPubkeyHex`.
- **`makePreferred` is broken for nsec users** — it calls the NIP-07 publish path directly,
  bypassing the store's signer branch, and the throw is only `console.error`'d. MLS chat
  requires nsec login, so this affects every chat user. Fix before shipping the settings screen.
- The wasm layer is unaffected: `decryptAttachment` takes ciphertext bytes and performs no
  network I/O, so where a blob came from is purely a JS decision.

### Direct GCS access from a nominated server — the three routes (not being built)

Superseded by the pull-mirroring decision above. Kept for the record.

Our current key belongs to `autodrafter-storage-prod`, which the architecture chart gives
"Storage Object Admin on all 4 buckets." A GCS HMAC key inherits its service account's
permissions and cannot be narrowed to a bucket, so that key is never distributable. Everything
below assumes purpose-made credentials instead.

1. **Per-operator credential into the shared bucket.** Stock `blossom-server` works as-is
   (`endpoint` / `bucket` / `accessKey` / `secretKey`). Blocked on reads: serving `GET` needs
   `objectViewer`, which is bucket-wide, and content-addressed keys (`{sha256}.{ext}`) leave no
   per-operator prefix for an IAM condition to bind to — so every operator could enumerate and
   fetch every user's ciphertext.
   *Refinement that fixes it:* grant `roles/storage.objectCreator` only (create, no read, no
   overwrite, no delete) and set `publicURL` to our doorway's blob endpoint, so `GET /:sha256`
   302s back to us and our conversation check still applies. Residual risk is a leaked
   write-only key admitting junk writes — a cost and abuse problem, not a confidentiality one.
2. **Per-operator bucket in our project.** Clean isolation, stock software works, and lifecycle
   stays uniform because every bucket is ours. Costs a bucket, a service account, a credential
   and a retention/lifecycle configuration per operator, all kept in step. Bucket creation is
   also rate-limited.
3. **Brokered per-object authorisation.** No standing credential: the server requests a
   short-expiry presigned `PUT` per blob from our backend. Scales without provisioning.
   Requires software we publish — no stock server can make that request.

**Per-user scope eliminates 1 and 2.** Not on quota grounds — the service account quota is
project-dependent and adjustable, so do not argue it that way — but because both require a
standing credential per operator. At user scale that is a credential lifecycle system (issue,
store, rotate, revoke on compromise or departure) plus a permanent population of live paths
into the bucket. Route 3 is the only one whose cost does not grow with the number of users.

Route 3 is also cheaper than it first appears: M5 already builds an Actix Blossom server with
BUD-01/02/06/11, streaming uploads and size caps. Adding a "broker mode" — request a presigned
URL from a parent instance instead of using local storage credentials — reuses that whole
surface. Shipping it as our own container also avoids handing users the three `blossom-server`
configuration traps documented above.

Note also that GCP's downscoped-token mechanism (Credential Access Boundaries) does not help
here: it issues OAuth tokens, while the S3-interoperability path these servers use is
HMAC-signed. The two do not meet.

### Scoping nomination to a smaller population

The population argument above is not tied to any specific role name — it is about credential
count, not trust level. Mapped onto this codebase's actual roles (`client`, `lawyer`,
`paralegal`, `super_admin`), three cut points are available, each changing which credential
routes become viable:

- **All roles (current decision).** Client accounts self-register with no vetting, so the
  credential population is unbounded and cannot be pre-approved. Routes 1 and 2 are out; only
  Route 3 (brokered, no standing credential) scales.
- **`lawyer` + `paralegal` only.** Both already pass through an approval gate —
  `is_approved_lawyer` for lawyers, invite-redemption for paralegals (see CLAUDE.md's
  Authentication & Authorization section). Gating server nomination behind the same checks used
  for `require_approved_lawyer_role` is a small addition, not new infrastructure. Still scales
  with headcount, so Route 1 is operable but not comfortable at large firm counts.
- **One nomination per verified firm.** Nothing in the current schema represents "a firm" as an
  entity separate from individual lawyer accounts — this would be new modelling, not a filter on
  an existing role. Worth noting as a prerequisite rather than a detail: this option requires
  firm-level accounts to exist before it can be built, which they do not today.

Whichever cut point is chosen, it is an authorization check at the point a server is added (and
re-checked before each credential is issued or renewed, if Route 1/2 is used) — not a change to
the Blossom protocol work itself.

### Implementing the lifecycle

**Do not use GCS soft delete for the six-month window.** Its policy duration is capped at 7–90
days, and per Google's docs "Object Lifecycle Management rules don't affect soft-deleted
objects… it is not possible to use Object Lifecycle Management to… permanently delete them."
Both halves of the intended behaviour fail on that mechanism.

Implement it at the application layer instead:

- **Withdrawal** = set a `withdrawn_at` on the `blobs` row. The object stays a live GCS object.
  Our `GET` refuses it; the UI renders an unavailable state. No GCS call at all.
- **Restoration** = clear `withdrawn_at`. Instant, idempotent, and available to either
  conversation participant — no ops involvement, no GCS recovery operation.
- **Permanent erasure at six months** = a lifecycle rule on `age > 180d`, or a sweeper worker if
  the trigger needs to be withdrawal date rather than object age. Note lifecycle keys off object
  age, so if "six months from withdrawal" is the intent rather than "six months from upload," it
  must be the worker.
- **The existing 6-month retention policy is now load-bearing in a good way** — it makes early
  erasure impossible even by mistake, which is precisely the guarantee the recovery window
  needs. Keep it, and keep it unlocked so the number stays changeable.
- **GCS's own 7-day soft delete stays** as a second net for genuine operator error (an
  accidental hard delete), which is what it is actually good for.
- **Log both transitions** to `audit_logs` — withdrawal and erasure, with actor, timestamp and
  object hash. ISO/IEC 27002:2022 A.8.10 expects deletion events to be recorded. Adding a new
  audit category needs the `CHECK` updated in both the migration and `dump.sql`, or the write is
  silently dropped.

Note the E2E consequence: reopening returns ciphertext. A user who has lost their MLS key
material gets bytes they cannot decrypt. Word the feature as reopening a *file*, not recovering
*documents*.

**IT cannot re-send a restored file into a conversation.** Only group members can produce a
valid application message for an MLS group; an admin holds no key and is not in the group's
member list. Restoration is therefore *always* "clear `withdrawn_at`, participant re-downloads
from the original `imeta` reference" — there is no admin-side re-injection path, and the support
runbook should not imply one.

**Local retention is the open design question this model creates.** If the device is the system
of record, the client should either prompt an explicit save or cache decrypted attachments
locally. Note the second option collides with a known gap: the IndexedDB snapshot is currently
plaintext (`../chat/mls-chat-architecture.md` §3), so caching decrypted legal documents there would
widen an existing at-rest exposure. Prompting an explicit save avoids that entirely and is the
safer default.

### Buzz findings (from a clone of block/buzz at main)

- Media host is derived from the relay's tenant host via `media_base_url_for_tenant()`; no
  client setting selects it. Foreign media is rejected at ingest:
  `if !is_local_media_url(value, media_base_url) { return Err("imeta url must be a local /media/ path") }`.
- `10063` returns zero hits repo-wide. Buzz is the strict end of the spectrum — useful as the
  model for *our* doorway, not for the settings screen.

### Status

Branch `teammate-d-dev`. M1 (the WASM media/encryption layer) is complete — 123 Rust tests pass,
including attachment round-trip and epoch-advance cases — and is unaffected by this decision.
M2–M4 have not started. The four failing Jest suites are pre-existing and unrelated: two an
ESM/Jest config issue with `@event-calendar`, two assertion drift in auth tests.

---

*This revision supersedes two earlier versions which assessed a different design — user-run
servers writing into one shared central bucket — and concluded it was self-contradictory. With
storage managed per operator, that objection does not apply. Buzz findings are read from its
source; Primal findings from its published client code; blossom-server findings from its
configuration schema.*