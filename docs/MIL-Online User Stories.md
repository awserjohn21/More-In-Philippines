**AUTODRAFTER**

User Stories & Product Concept

*Rev. 6 — Draft for Approval (Terminology: Server → Host; Referral-Fee Model Removed)*

**Change summary since Rev. 3:** Duplicate User Types section deduped. Contact Lawyer and end-user flows rewritten with host-generated key handling (explicit design choice — see §Security). Global Directory contradiction resolved on the Nostr-signed announcement path. Calendar row corrected to reflect actual repo state (custom React grid over Postgres with read-only NIP-52 overlay; library migration and NIP-52 write support are on the roadmap, not shipped). Chat System row updated to Marmot. Head Tech Admin role defined. end-user Conference Rooms section completed. Payment options completed. New Security section added, structured OWASP-first with ISO/IEC 27000-series governance framing. Empty Resources and placeholder "CARDS UP TO DISCUSSION" text removed or resolved. ISO reference blurbs at the end are reworded to reflect the federation model (each operator is the controller/processor; the maintainer team is a software vendor). New "Explicitly Out of Scope for Version 0" subsection stating Postgres remains canonical for bookings while Lightning payment is tied to slot reservation.

# **Concept**

Lawyer referral platform built as a federation of independent Hosts.

A **Host** is a paid, independently operated MIL - Online instance — Can be run by anyone who request to set up their own instance

A **Contact** is a lawyer listed on a Host/s.

An **End-user** is a regular person that is seeking a lawyer for either a consult or for a legal case.

* Every lawyer on the platform chooses a role: operate a Host or apply to a Host as a Contact (be listed on that Host's roster and receive end-user referrals through it).

* Hosts allows the end-user to discover Contacts; in return, Contacts pay the Host operator an onboarding or training fee before usage of the instance.

* Each Host is fully independent — it owns its own instance, lawyer roster, end-user data, case files, and payment infrastructure. Aggregate Host metadata (name, endpoint, roster summary) is shared on the social layer via signed Nostr announcements.

* A Contact may apply to and be listed on multiple Hosts, carrying one portable identity (Nostr keypair) across all of them.

* MIL - Online also acts as the Application Programming Interface (API) endpoint for features exposed to MIL - Offline (VD): Video Conferencing, Messaging, Calendar, and the Payment Layer.

# **Similarity / Concept Inspiration**

* **Nostr relays** — similar in topology: each Host is an independently operated infrastructure, and lawyers (like Nostr identities) are portable across Hosts. A Contact's keypair-based identity works on any Host that accepts their application, the way a Nostr public key (npub) works on any relay. https://nostr.com

* **Mastodon** — anyone can pay to stand up and operate their own instance, set their own rules, and admit members; users join an instance rather than a central platform, and instances are discoverable through a shared directory. https://joinmastodon.org

* **WordPress (self-hosted)** — similar in software distribution: MIL - Online is the product each Host operator installs and runs as their own instance, while the creator company maintains the software.

# **Personas**

## **Persona 1 — MIL - Online (Creator Company)**

* Provide MIL - Online Host instances to users who choose the Host-operator role.

* Primary source of revenue is from system onboarding operators and training their IT (Persona 8\) personnel..

* Operate the Global Host Directory so end-users and MIL - Offline can discover independent Hosts.

* Publish signed software updates; track version adoption across the federation via opt-in telemetry.

* Provide limited-liability maintainer support to Host operators (escalated tickets, documentation). The operator bears responsibility for their own Host.

## **Persona 2 — Super Admin (Host Operator)**

* Own and operate their own MIL - Online instance — their brand, roster, data, rules.

* Have BTCPay Server payment infrastructure bundled and provisioned with the instance.

* Review and approve or reject applications from lawyers who want to join the Host as Contacts.

* Refer incoming end-users to Contacts and earn lawyer onboarding and platform training fees.

* Track bookings, availability, and invoices across all Contacts on their Host.

* Track and maintain invoices issued through their Host on a permanent, filterable log (filterable by individual Contact).

* Appear in the Global Host Directory so end-users and MIL - Offline can find the Host.

## **Persona 3 — Contact Lawyer**

* Apply to one or more independent Hosts and be listed as a Contact upon approval.

* A single portable identity usable across every Host they join.

* A way to gain end-users through Host referrals.

* An easy way to create invoices and get paid via Lightning/Bitcoin.

* Be notified when an end-user has been assigned to them on any Host they belong to.

## **Persona 4 — Multi-Homed Contact Lawyer**

* Broader audience by being listed on multiple Hosts simultaneously.

* A consolidated view of bookings across all Hosts they belong to (or at minimum, per-Host dashboards under one identity).

* Track lawyer-end-user bookings using each Host's platform via the social layer.

* Able to create and track invoices per Host, and generate pro bono offers (one per lawyer per calendar month).

* Leave a Host (or be removed) without losing their identity or standing on other Hosts.

## **Persona 5 — End-user**

* Access to a wide range of lawyers across many independent Hosts.

* Browse the Global Host Directory, pick a Host, and book one of its Contacts easily.

* Payment is fast and smooth.

* Able to inquire with a lawyer.

* Able to apply for pro bono services.

* Meet the lawyer through an online video call.

* Able to share documents or share screen with lawyer during video conference.

* Submit reviews and ratings after appointments.

## **Persona 6 — MIL - Offline (VD)**

* Browse the Global Host Directory.

* View a selected Host's own list of Contacts.

* Connect directly to the chosen Host to book an appointment.

* Meet the lawyer through an online video call.

* Use a chat system with the lawyer.

* Have legal documents generated and forwarded to show to the lawyer.

## **Persona 7 — Maintainers (Creator Company Development Team)**

* A dashboard to track bugs and escalated issues reported by Host operators and Tech Admins across the federation.

* Documented list of software bundled in a Host instance and how to maintain and update it.

* A version and health telemetry view (opt-in) of deployed Hosts to coordinate updates and security patches.

## **Persona 8 — Host Tech Admin / Head Tech Admin**

* Receive direct training from the MIL - Online maintainer team on installing, configuring, and maintaining the Host instance (backend, database, BTCPay/Lightning node) — the technical counterpart to the Super Admin's onboarding call, and the source of the training-fee revenue described in Persona 1\.

* Training and setup guide for the Host and its bundled instance.

* Onboard new Contact Lawyers technically — guide them through account creation, document upload, and liveliness-check troubleshooting, and confirm their instance access once the Super Admin approves.

* Onboard new Tech Admin hires — walk them through account creation and verification.

* Troubleshoot problems on their own Host, or as reported by that Host's Contacts and operator.

* A dashboard showing tickets created by Contacts and the Super Admin of their own Host.

* A way to escalate persistent bugs to the MIL - Online maintainers.

* Head Tech Admin (the first-seeded Tech Admin per Host) additionally verifies additional Tech Admin accounts.

# **Identified User Types**

| Role | Description |
| :---- | :---- |
| Super Admin | Owns and operates an independent Host instance. Manages the Host's Contact roster.. |
| Tech Admin | Information Technology (IT) support for a single Host. Accessed via a dedicated, access-controlled admin login not exposed in primary navigation. The first-seeded Tech Admin per Host is the Head Tech Admin, who can verify additional Tech Admin accounts. |
| Contact Lawyer | Listed on one or more Hosts, admitted by application and approval. Carries one portable Nostr identity across every Host they join. |
| end-users | End users seeking legal services. Register on any Host directly, and browse Hosts and lawyers via the Global Host Directory. |
| Maintainer | MIL - Online creator-company development team. Owns software distribution, the Global Directory, and escalations. Accessed via a separate URL. Does not own the infrastructure hosting lawyer or end-user data — each Host operator does. The MIL - Online codebase is Free and Open Source Software (FOSS); specific license (e.g., MIT, AGPL) is to be decided before production deployment — see Open Decisions. |

# **Features**

## **Core Features (Version 0\)**

These features are targeted for the initial Version 0 deployment.

| Feature | Effort | Status |
| :---- | :---- | :---- |
| Account Registration (end-user & Layer) | Medium | Basic implementation exists |
| Per-Host Directory (end-user side) — list of Contacts with specialization and brief introduction | Medium | Not started |
| Host Provisioning & Billing — self-service flow for a provisioned instance with bundled Host-owned BTCPay Server | Hard | Not started |
| Calendar — booking, availability, and event management for all users. Current: custom React grid over Postgres lawyer\_time\_slots (source of truth), with read-only Nostr Implementation Possibility 52 (NIP-52) overlay for kinds 31922 (date-based) and 31923 (time-based). Decided (see Calendar Library Decision below): UI migrates to react-big-calendar; NIP-52 write support ships in reduced scope (publish availability \+ accept kind 31925 RSVPs as informational only — every Lightning-payment-linked booking still resolves exclusively through the Postgres slot lock). Nager.Date supplies public holidays geolocated to each user's locale (see Open Decisions for the location signal), defaulting to the Philippines given the current market. Target: end of September. | Medium | Partial — custom grid live, NIP-52 read-only overlay live, react-big-calendar migration and reduced-scope NIP-52 write pending |
| Chat System — messaging between Contact-and-end-user, and Contact-and-Super Admin; Marmot protocol (Messaging Layer Security over Nostr) | Hard | Under revamp — Marmot replacing prior implementation |
| Conferencing — video call and document (word doc) collaboration capability between Contact and end-user using WebRTC and Quill JS. | Hard | Basic Implementation |
| Super Admin Dashboard — roster, application queue | Easy | Basic Implementation |
| Tech Admin Dashboard — tickets scoped to their own Host | Medium | Not started |
| Contact Lawyer Dashboard — bookings, sales, cases, per Host under one portable identity | Medium | Partial implementation |
| Payment Layer — BTCPay Server owned and hosted by each Host. | Medium | Implemented (Under Revamping Status Front End only) |
| Host Roster Management — including Contact Application Workflow (profile, affidavit, liveliness check → Super Admin approves or rejects) | Hard | Basic Implementation |
| Data ownership by design — no Host can view another Host's lawyers or end-users; each Host is a separate instance with its own local database | Easy | Architectural — enforced by design |

## **Calendar Library Decision (Resolved)**

Resolved for Version 0, target end of September, with 5 full-time engineers assigned across different feature tracks so calendar work does not compete with Chat System, Conferencing, or Payment Layer for the same hours.

| Factor | react-big-calendar | FullCalendar |
| :---- | :---- | :---- |
| Installation cost | Already a dependency in package.json — zero new install | New dependency; new supply-chain surface to audit before a hard deadline |
| License | MIT, fully free | MIT core, but resource-timeline and some premium views require a commercial license |
| Feature set | Month/week/day/agenda views, Google-Calendar-style. No built-in resource/multi-lawyer column view | Most complete feature set: resource views, timeline, drag-drop, timezone handling |
| Fit for Version 0 scope | Sufficient — Version 0 calendar is scoped to each Contact's own booking/availability view, not multi-Contact resource columns | Exceeds Version 0 scope; resource/multi-column views read as post-launch nice-to-have |
| Deadline risk | Lower — no new dependency onboarding, removes the existing "unused dependency" cleanup item automatically | Slightly higher — new dependency to integrate and test under time pressure |
| Maintenance status | Mature but slower-moving; worth a quick check of recent commits/issues before committing, since "already installed" is not the same as "actively maintained" | Actively maintained, official React binding, larger community |

**Decision: react-big-calendar.** For Version 0's scope (single-Contact booking calendar, no multi-lawyer resource columns), it closes the gap with no new dependency, no license cost, and no supply-chain risk added this close to the September deadline. FullCalendar's advantages (resource views, larger ecosystem) target a capability Version 0 does not need. Removing react-big-calendar as an unused dependency is no longer necessary — it is now used, not orphaned.

**Where large language model (LLM)-assisted development sits in this decision.** LLM assistance lowers the cost of hand-writing UI code that used to justify pulling in a heavier library — basic grid rendering, event positioning, styling to match the platform's specific non-templated design (per UI/UX Design Principles), and click-handler wiring are all cheaper to generate correctly today than in the past. That is part of why react-big-calendar's narrower feature set is an acceptable trade for Version 0: any small gap versus FullCalendar's resource views is now cheaper to close with LLM-assisted code than it would have been previously, if it turns out to be needed post-launch.

LLM assistance does **not**, however, reduce the correctness risk in the parts of calendar logic that are hard for reasons unrelated to how much code there is to write: timezone math (the Asia/Manila ↔ Coordinated Universal Time (UTC) round-trip already tracked as a separate Open Decision), recurring-event edge cases, and accessibility semantics for Web Content Accessibility Guidelines (WCAG) 2.2 AA. Those need deliberate test coverage regardless of whether the underlying code came from a library, was hand-written, or was LLM-generated — a library's real value was never "less code to write," it was "years of production bug reports already baked in." LLM-assisted development is a tool for writing code faster; it is not a substitute for that accumulated correctness, so the timezone and identifier-mapping Open Decision items below remain fully in force and are not shortened by this decision.

## **Features for Study and Future Deployment**

These features are outside the current timeframe and require further research before implementation. They will roll out in subsequent minor and major updates.

* **Global Host Directory (Hard).** Public-facing listing of independent Hosts, allowing VD and end-users to browse Hosts and their lawyer rosters. Hosts register and announce themselves via signed Nostr events upon provisioning. The directory is a discovery layer only; it is not authoritative for identity or trust. This resolves the earlier proposal contradiction between "encrypted JSON file" and "Nostr-based Host announcements" in favor of the signed-Nostr-event path, which fits the federation model.

* **File Manager / Document Tracker (Hard).** Per-end-user document tracking and versioning.

# **Explicitly Out of Scope for Version 0**

These items are called out to prevent re-litigation in planning discussions. They are not being built in Version 0 and would require the design constraint noted below to change before they could be reconsidered.

* **NIP-52 as the source of truth for bookings.** PostgreSQL remains canonical for the booking table (lawyer\_time\_slots) as long as Lightning payment is tied to slot reservation. Relays have no locking primitive comparable to a database row lock, so a fully relay-backed booking flow admits a double-booking race: two end-users can both observe a slot as open and both initiate Lightning payments for it. Mitigations exist (short-lived "claim" events with a 2–3 minute payment window before expiry, treating a slot as booked only once a payment-confirmed event is observed) but narrow rather than eliminate the race. Decentralizing bookings is not on the Version 0 roadmap. Postgres remains the sole arbiter of the paid-booking commit, but once a slot is booked, the Contact's NIP-52 availability event (kind 31922/31923) is still re-published to reflect the updated state — so external NIP-52 clients and MIL - Offline see accurate availability, even though they never participate in the commit decision itself. This write-through sync is part of the reduced-scope NIP-52 write support already adopted in the Calendar Library Decision. See Calendar Library Decision (under Core Features) for how this maps to the Version 0 implementation plan.

* **Full-decentralization of end-user case data.** Case files, affidavits, and liveliness-check artifacts remain on the Host operator's local PostgreSQL \+ object storage. Publishing this material to Nostr relays is out of scope regardless of encryption, because it removes the operator's ability to satisfy Philippine NPC data-controller obligations under Republic Act 10173\. A client-side-storage alternative (IndexedDB / local SQLite, no shared server-side case-file table) has been proposed and is tracked as an Open Decision — not yet adopted.

# **Proposed / Identified Flow (Version 0\)**

## **Lawyer Role Selection**

* From the landing page, a lawyer can either register on a partner Host as a Contact, or apply for Host setup as a Super Admin.

* A Contact may later upgrade to operate their own Host without creating a new identity.

## **Contact Lawyer Onboarding**

* Register on a partner Host.

* The Host generates the Nostr public key (npub) and Nostr secret key (nsec) at account creation. The nsec is shown once at registration for the user to store in a password manager; at rest it is stored encrypted with a key derived from the user's password. Details in the Security section (§Key Management).

* Upload documents for verification (government-issued identification and affidavit — the affidavit already contains the Contact's Integrated Bar of the Philippines (IBP) number, so a separate IBP record upload is not required).

* Complete the Machine Learning (ML)-assisted liveliness check.

* Wait for verification. Only after verification can the Contact appear in the Host's lawyer list and access the full dashboard.

## **Super Admin Onboarding**

* Apply as a Host operator. Receive a reference number for payment and an onboarding ticket.

* An onboarder from the maintainer team contacts the applicant with a conference call link.

* The onboarder walks the applicant through features on a demo Host, and guides setup of their MIL - Online \+ BTCPay instance.

* If the applicant chooses, they can allow the onboarder remote access to the intended setup device via Tailscale (the onboarder guides Tailscale setup as needed). Alternatives (WireGuard, Secure Shell reverse-tunnel) are available for operators who prefer them.

* On successful setup, payment is initiated, and the operator receives documentation and manuals to allow their Tech Admin team to manage and maintain the instance.

## **Super Admin — Ongoing Use**

* **Login.** On the operator's own MIL - Online instance URL, login uses the account password to unlock the operator's nsec for session signing. The Super Admin role is granted based on the verified npub.

* **Dashboard.** Cards summarizing the Host's state — number of Contacts, list of applicant lawyers awaiting review, count of unverified lawyers. Ongoing-case/end-user counts and income figures are deliberately excluded from the Super Admin's dashboard for end-user and Contact privacy.

* **Lawyer Management Tab.** Verified and unverified filters:

* Verified — availability by calendar, ongoing cases, invoices per Contact (linking to invoice detail).

* Unverified — documents submitted plus liveliness-check results, with Accept / Deny buttons.

* Denied applicants: the record and npub are retained solely to prevent duplicate re-application and to preserve audit trail; personally identifiable information beyond the npub is purged after 6 months.

* **Invoice Page.** View invoices generated by Contacts on the Host, filter by Contact, and generate invoices for other use.

* **Reports / Ratings Page.** end-user-submitted reviews and ratings for Contacts on the Host. Includes moderation controls for evidently abusive submissions.

## **Tech Admin — Ongoing Use**

* Access is on a URL not exposed through primary front-end navigation. Accounts created via this URL are classified as Tech Admin.

* **Account Creation.** Similar to lawyers, an npub and nsec are generated by the system. The Tech Admin stores their nsec. IT personnel submit a company identification card or proof of employment (with photo) and complete a liveliness check. The account waits for verification from the Super Admin or Head Tech Admin.

* **Login.** Password unlocks the nsec on the Host side; same flow as other roles.

* **Dashboard.** Tickets grouped by urgency and status: Urgent, Resolved, Escalated, Ongoing, Free.

* Urgent — tickets flagged as major by the reporting lawyer.

* Resolved — closed tickets.

* Escalated — tickets forwarded to the MIL - Online maintainer team for software-vendor-side issues.

* Ongoing — tickets accepted or assigned to the current Tech Admin.

* Free — tickets not yet claimed.

* **Escalation Page.** Escalates a selected ticket. Contains title, body, urgency type, and the original ticket attachments. Escalation channel choice (automated email via maintainer-side API, custom webhook, or issue submitted to the maintainer repository) is set by maintainer team policy, not per-Host.

## **Contact Lawyer — Ongoing Use**

* **Login.** Password unlocks the nsec so the Host can sign on the Contact's behalf. Unverified Contacts see only an empty dashboard and can access only their profile to add basic information, on-chain address, and Lightning URL for payments.

* **Dashboard (verified).** Cards:

* List of ongoing cases assigned to the lawyer.

* Weekly calendar showing bookings, created events, and conference times.

* List of upcoming public holidays for the user's geolocated locale (from Nager.Date; defaults to the Philippines — see Open Decisions).

* Income chart.

* **Calendar Page.** Comprehensive calendar with day, week, and month views. Current implementation is a custom React grid backed by Postgres. Roadmap: migrate the UI to a library (candidates evaluated in the companion Calendar Library Comparison document), and extend NIP-52 support from read-only overlay to publish/RSVP (kinds 31922, 31923, 31925\) via nostr-tools. Nager.Date supplies public holidays as background events, geolocated to the user's locale rather than hardcoded to the Philippines (see Open Decisions).

* **Invoice Page.** Configure pricing, and view and create invoices for end-user services.

* **Conference Tab.** Rooms with specific end-users (end-users using either VD or the MIL - Online Host itself). On joining, users see a collaborative document, webcam view, and standard conference controls.

* **Chat.** A dedicated tab or a collapsible chat panel (design choice deferred). Messaging runs on the Marmot protocol (Messaging Layer Security over Nostr), reusing the Contact's Nostr keypair — no separate chat account.

* **Profile.** Add additional information, edit display name (default is npub), configure wallets, profile picture, and banner. Includes a "Leave this Host" action to request removal from the roster.

* **Bug Reporting Page.** Create tickets for the Host's Tech Admin team.

* **Reviews.** View feedback and ratings from end-users.

* **Management Tab:**

* A much more comprehensive view on on-going cases, availability, and other management features for him/her.

## **end-user — Ongoing Use**

* end-users arrive at an MIL - Online Host via the Global Host Directory on the MIL - Online main website, or via web search, ads, or referrals.

* **Account Creation.** The end-user provides a username and (optional) profile picture. The Host generates the end-user's npub and nsec — shown once, stored encrypted. end-users do not require verification like other roles.

* **Login.** Password unlocks the nsec on the Host side.

* **Feed (Lawyers list).** end-users see the list of lawyers, filterable by location and specialization, and sortable by consultation fee and rating. Location is acquired from the browser Geolocation API on explicit consent, with a manual city dropdown as fallback.

* **Selecting a Lawyer.** The end-user sees the lawyer's booking availability and general information. Options:

* Inquire — opens the Chat interface with the lawyer.

* Apply for pro bono — checks the lawyer's monthly pro bono availability. If available, generates a pro bono application document; if not, the option is disabled for the current month.

* Hire — proceeds to the payment step below.

* Book an appointment — proceeds to Lawyer Booking below.

* **Lawyer Booking.** The end-user selects a date from the calendar and picks a time from the available slots.

* **Payment.** The end-user selects one of three options:

* Lightning payment — invoice generated via the Contact's BTCPay Server store; paid over the Lightning Network.

* Pro bono — grayed out if unavailable for the current month; otherwise generates a pro bono application document requiring no payment.

* On-chain payment — invoice generated for on-chain Bitcoin payment to the Contact's on-chain address.

* **Conference Rooms.** end-users see the virtual conference room for their booked appointment, join at the scheduled time, and use the collaborative document, webcam view, and conference controls together with the lawyer.

* **Post-Appointment Review.** After an appointment concludes, the end-user is prompted to submit a rating (1–5) and a written review. Reviews attach to the appointment record so only actual end-users of a lawyer can review that lawyer.

# **Security**

The Security section is drafted as a standalone companion document, \*MIL - Online — Security (Rev. 4 Draft, v4)\*, which is intended to be pasted here in full or cross-referenced. It is structured in three parts: (1) Threat Model, (2) Baseline Controls shipped by the maintainer, (3) Operator Responsibilities. It follows the Open Worldwide Application Security Project (OWASP) Application Security Verification Standard (ASVS) 4.0 as the practice layer and maps to ISO/IEC 27002:2022 as the governance layer.

**Summary of key design decisions relevant to Security:**

* Host-generated Nostr keys are a deliberate choice for the MIL - Online audience — legal end-users and many lawyers will not reliably use a browser signer extension. The nsec is encrypted at rest with a key derived from the user's password (Argon2id) and never leaves the Host in cleartext. See §Key Management in the Security document.

* Session model: password unlocks the nsec on the Host for signing during the session; the browser receives a short-lived, HttpOnly \+ Secure \+ SameSite=Strict session cookie.

* Full-disk encryption via Linux Unified Key Setup (LUKS) is offered during provisioning; column-level encryption (pgcrypto) covers the highest-sensitivity fields.

* Marmot end-to-end encryption protects Contact-to-end-user and Contact-to-Super Admin messaging; Nostr relays are treated as untrusted transport.

* Under the federation model, each Host operator is the Personal Information Controller (PIC) for their tenant and registers with the National Privacy Commission (NPC) under Republic Act 10173\. The maintainer team is a software vendor, not the PIC.

# **Methods to Connect MIL - Offline / Mobile App to Independent Hosts**

* The Global Directory returns each Host's public endpoint; VD connects directly over HTTPS.

* For Hosts behind Network Address Translation (NAT) or without a public IP address: reverse tunneling to a stable endpoint, or

* Nostr-relay-mediated connection — the Host announces itself via signed Nostr events and exchanges connection details or messages over relays (Marmot for messaging).

# **Superseded By the Federation Model (Not Reinstated)**

These items were tied to the earlier centralized, multi-tenant deployment model and remain removed. They do not fit the federation model regardless of individual feature merit.

* Multi-tenancy language throughout ("tenant," "tenant isolation," subdomain- or account-scoped hosting).

* Open decision on shared tables plus Postgres row-level security versus schema-per-tenant — moot; each Host has its own database.

* "BTCPay Server provisioned per lawyer on the shared platform" — each Host now owns and hosts its own BTCPay instance, with per-Contact stores.

* "Onboard new host companies as tenants without provisioning new server infrastructure" (Persona 1 want, Rev. 2 language, predates the Server/Host rename) — provisioning per-Host infrastructure is now the core of MIL - Online's business.

* Canvas and Shopify hosted-SaaS analogies — replaced with Nostr, Mastodon, and WordPress federation analogies.

* "Firm Directory" as a tenant listing — replaced by the Global Host Directory.

# **Suggestions**

* **Nostr-based Host announcements.** Nostr-style events signed by the Host's key are censorship-resistant and fit the federation identity model. Adopted as the Global Directory mechanism.

* **MIL - Online revenue model.** Onboarding and training fees charged to Host operators at setup (see Persona 1), not a referral-fee cut on end-user payments. Separately, each Host operator may charge its own Contacts an onboarding or training fee before usage of the instance (see Concept).

* **Multi-homing rules.** Conflicts of interest arising from a Contact being listed on multiple Hosts are initially disclaimed to end-users through the end-user-facing lawyer profile.

* **Data portability.** A Contact can export, when leaving a Host, whatever data of theirs is stored locally on that Host (invoices they issued, cases they handled, their own reviews). Format is a signed Nostr event bundle so any receiving Host can verify authenticity.

* **Update distribution.** Operator-approved updates for Host instances. A minimum-supported-version policy governs eligibility for Global Directory listing.

# **Problems / Known Risks**

* **IBP Verification Integration.** Third-party dependency with no contract or Service Level Agreement (SLA). Verification depends on two undocumented endpoints — https://www.myibp.ph/rest-api (token generation) and https://admin.myibp.ph/verify/user (lookup) — that the Integrated Bar of the Philippines has not published as a stable public API. There is no versioning, no changelog, and no availability guarantee. The specification states explicitly that this is an unofficial integration against a third-party live website, not a contracted API integration. Fallback: on IBP endpoint failure, the Contact uploads a manual Portable Document Format (PDF) of their IBP record and the Super Admin eyeballs it as part of the verification step. Successful IBP lookups are cached to reduce load on the third-party endpoint.

# **Open Decisions**

* **Holiday geolocation signal.** Nager.Date supports lookups by country code for many countries, not just the Philippines, so localizing the holiday list to each user's locale is technically straightforward. What's not yet decided is which location signal drives it: (a) the browser Geolocation API on explicit consent, reusing the same mechanism already specified for the end-user's lawyer-proximity search in the Feed flow, or (b) the user's stored profile location (the geohash column already in the users table schema), avoiding a repeated live geolocation prompt. Also needs a defined fallback for countries Nager.Date does not cover, and confirmation of whether this applies to the Contact Lawyer's own calendar, the end-user's view, or both. Defaults to the Philippines until resolved.

* **Super Admin dashboard privacy vs. Persona 2 tracking wants.** The Super Admin Dashboard cards were revised to exclude ongoing-case/end-user counts and income figures for end-user and Contact privacy. This is currently narrower than what Persona 2 (Super Admin) states as a want — "track bookings, availability, and invoices across all Contacts," and "track and maintain invoices... on a permanent, filterable log" — and narrower than the Lawyer Management Tab, which still shows "invoices per Contact (linking to invoice detail)." Not yet reconciled: either the Dashboard summary cards stay privacy-limited while the detailed Invoice Page and Lawyer Management Tab retain fuller visibility (a plausible split: aggregate dashboard is private, per-Contact drill-down still exists for legitimate business operation), or Persona 2's wants and the other flow sections need to be narrowed to match the Dashboard's new privacy stance. Flagged for the next revisioning pass.

* **Client-controlled case-data storage (IndexedDB / local SQLite).** Proposal under consideration: instead of case files, affidavits, and liveliness-check artifacts living in a shared server-side case-file table on the Host operator's PostgreSQL (current model, see Explicitly Out of Scope), each party keeps their own local copy — end-user via browser IndexedDB, Contact Lawyer via a separate local store — with no shared server-side case-file table at all. This would reduce the Host operator's data-controller footprint and NPC/PIC exposure under Republic Act 10173 (consistent with the earlier "Servers are just meeting places, they don't keep tabs on client" direction), but raises open questions not yet resolved: durability (browser storage can be cleared, losing the end-user's own record), cross-device access (no sync layer specified), how the Contact Lawyer's copy and the end-user's copy would ever reconcile into one case record without some shared channel, and whether lawyers' own professional record-keeping obligations (e.g., IBP rules) require a durable copy somewhere regardless. Not yet decided; the current "Full-decentralization of client case data" item in Explicitly Out of Scope stands as-is until this is resolved.

* **NIP-52 booking-sync timing.** Once a slot is booked and committed in Postgres, the write-through re-publish of the Contact's NIP-52 availability event (kind 31922/31923) can be synchronous (block the booking confirmation briefly until the Nostr publish succeeds) or asynchronous/best-effort (confirm the booking immediately, publish to relays shortly after via a background job or retry queue). This does not affect booking safety — Postgres remains the sole commit authority either way — but it determines how long an external NIP-52 client or MIL - Offline can see a just-booked slot as still open. Leaning toward async/best-effort, consistent with how relays are already treated as unreliable transport elsewhere in this document, but not yet decided.

* **MIL - Online codebase license (FOSS).** The codebase is confirmed Free and Open Source Software, consistent with the WordPress and Mastodon self-hosted analogies in Concept Inspiration. Specific license is not yet chosen: options include MIT (simplest, permissive, matches the Marmot MDK dependency's own MIT license, but allows a competitor to fork and run a closed competing hosted service without contributing back) versus AGPL (common for platforms monetizing via hosting/services rather than the software itself, closes the fork-and-compete-without-contributing gap, and is fully compatible with an MIT-licensed dependency like Marmot MDK). Note: the Marmot MDK's MIT license does not constrain MIL - Online's own license choice either way — permissive dependencies are compatible with any license MIL - Online chooses for itself. **Must be resolved before production deployment; not required for Version 0 development.**

* **Super Admin Onboarding flow vs. revised Persona 8\.** Persona 8 (Host Tech Admin / Head Tech Admin) now explicitly owns receiving maintainer training on installing, configuring, and maintaining the Host instance. The Super Admin Onboarding section under Proposed / Identified Flow still describes the maintainer's onboarder walking the Super Admin personally through the technical setup and BTCPay/MIL-Online installation. These two need to be reconciled — likely by routing the hands-on technical walkthrough to the Tech Admin (or Head Tech Admin) rather than the Super Admin, consistent with Persona 8's new duties. Flagged for the next revisioning pass, not yet applied to the Flow section.

* Chat UI shape: dedicated tab versus collapsible chat panel.

* Default Nostr relay set for Host announcements and Marmot messaging.

* Consolidated multi-Host dashboard for Multi-Homed Contact Lawyers (Persona 4\) — target release.

* Break-glass procedure for Super Admin account recovery — who co-signs, how identity re-verification works.

* Minimum-supported-version window for Global Directory listing (proposal: current release minus one minor version).

* pgcrypto column-encryption scope — precise column list to encrypt, with search and reporting implications documented.

* **Timezone handling for calendar migration.** Bookings default to Asia/Manila; NIP-52 events are UTC by spec with optional start\_tzid / end\_tzid tags. The react-big-calendar migration needs explicit timezone handling, and the round-trip between Postgres timestamps and NIP-52 tzid tags needs to be specified before write support ships.

* **Postgres ↔ NIP-52 identifier mapping.** When NIP-52 write support lands, the lawyer\_time\_slots row and the published Nostr event need a stable identifier that maps between them (proposal: NIP-52 d tag as a UUID stored in a new column on lawyer\_time\_slots). Spec this before implementation, not during.

# **UI/UX Design Principles**

* Light theme only — a light theme conveys a legal-services feel. Accent with darker or dark-pastel colors (brown, forest, muted navy).

* Avoid stylized fonts. Prioritize readability across headings, navigation, and body text.

* Avoid flat modals and flat tones. Use thin-bordered boxes or floating boxes with subtle drop shadow.

* Professional and clean over stylized or newspaper-feel.

* Avoid cartoonish colors like bright yellow, and cartoonish elements like animated helper characters.

* Uncluttered layouts. Responsive by default — use percentage-based widths rather than hardcoded values.

* A smooth top-level flow: landing page → list of lawyers → booking.

* **Font choices.** Open Sans, Roboto, Lato, Montserrat, Helvetica for body and interface. For headings or formal brand accents, pair with a crisp serif such as Georgia or Baskerville.

* **Accessibility.** Target Web Content Accessibility Guidelines (WCAG) 2.2 Level AA. This applies to color contrast, focus indicators, keyboard navigation, and semantic markup.

* **Localization.** Ship with English at Version 0; Filipino (Tagalog) as the first localization target given the Philippine market.

# **Resources**

* **Figma design.** https://www.figma.com/design/NKle8Z7McLJ9foNJGPIzyo/MIL-Online

* **Companion documents.** MIL - Online — Security (Rev. 4 Draft, v4); MIL - Online — Payment Architecture; MIL - Online — Backend Stack (Rust with Actix Web, tokio, sqlx, reqwest on Debian 12); MIL - Online — Calendar Library Comparison (FullCalendar, react-big-calendar, Schedule-X, Toast UI, DayPilot vs. NIP-52 as store).

* **Reference protocols.** Nostr Implementation Possibilities (NIPs) — https://github.com/nostr-protocol/nips ; Marmot protocol — https://github.com/marmot-protocol/marmot ; Messaging Layer Security (Request for Comments 9420\) — https://datatracker.ietf.org/doc/rfc9420/

* **Third-party tooling.** FullCalendar — https://fullcalendar.io ; nostr-tools — https://github.com/nbd-wtf/nostr-tools ; Nager.Date — https://date.nager.at ; BTCPay Server — https://btcpayserver.org

# **Reference Standards**

These standards frame the MIL - Online platform. Under the federation model, each Host operator is the controller/processor for their tenant of data. The maintainer team is a software vendor, not a cloud service provider or Personal Information Controller.

* **ISO/IEC 27001** — Information Security Management Systems (ISMS). Applied at the operator level; each Host operator maintains their own ISMS scope covering their tenant. https://www.iso.org/standard/27001

* **ISO/IEC 27002:2022** — Code of practice for information security controls. The Baseline Controls (§Security) and Operator Responsibilities (§Security) sections map primarily to Annex A.5 (organizational), A.6 (people), A.7 (physical), and A.8 (technological). https://www.iso.org/standard/75652.html

* **ISO/IEC 27017** — Cloud-services controls. Applies to each Host operator in their role providing a service to their Contacts and end-users (not to the maintainer team). https://www.iso.org/standard/43757.html

* **ISO/IEC 27018** — Protection of Personally Identifiable Information (PII) in public clouds. Applies to each Host operator using third-party hosting. https://www.iso.org/standard/76559.html

* **ISO/IEC 27701** — Privacy Information Management System (PIMS). Registration as PIC with the NPC under Republic Act 10173 is the Philippine implementation. https://www.iso.org/standard/71670.html

* **ISO/IEC/IEEE 29148:2018** — Requirements engineering. Standard for structuring and evaluating requirements documents. https://www.iso.org/standard/72089.html

* **ISO/IEC/IEEE 42010:2011** — Systems and software engineering — architecture description. Standardizes how architectural decisions (federation model, key management, onboarding-fee flow) are documented. https://www.iso.org/standard/50508.html

* **ISO/IEC 25010** — Systems and Software Quality Requirements and Evaluation (SQuaRE) — Quality Model. Useful as a design-review checklist across security, reliability, maintainability, and portability. https://www.iso.org/standard/78176.html

* **ISO/IEC 12207** — Software life cycle processes. https://www.iso.org/standard/63712.html

* **ISO/IEC 15288** — Systems life cycle processes. Systems-level counterpart to 12207 for the broader platform (infrastructure, payments, directory) beyond just software. https://www.iso.org/standard/81702.html

* **ISO 20022** — Financial services universal message scheme. Reference only, in case MIL - Online interoperates with traditional banking rails (e.g., Bureau of Internal Revenue remittance, bank payouts) alongside Lightning and Bitcoin. https://www.iso.org/standard/84183.html

# **Appendix A. Changes From Rev. 4 (Approved Draft) to Rev. 6**

* Renamed the core deployment entity from “Server” to “Host” throughout the document, per house-style decision. BTCPay Server (the third-party product name) was left unchanged. One historical Rev. 2 quote (“host companies… server infrastructure”) was preserved as-is with a note, since it predates and is unrelated to this rename.

* Fixed two mechanical collisions introduced by the rename: “operate/host a Server” → “operate a Host”, and “listed on a server/s” → “listed on a Host/s”.

* Removed the referral-fee business model. MIL - Online's own revenue is now onboarding and training fees charged to Host operators at setup (Persona 1); each Host operator may separately charge its own Contacts an onboarding or training fee before usage (Concept). Removed referral-fee payment-status tracking from the Super Lawyer's Lawyer Management Tab and the Contact Lawyer's Invoice Page, and rewrote the Suggestions → MIL - Online revenue model bullet accordingly.

* Introduced the End-user role, replacing “Client” throughout Personas, Identified User Types, Features, and Flow sections. End-users do not require verification, consistent with prior revisions.

* Renamed the Host-operator role from “Super Lawyer” to “Super Admin”. Initially applied only to Persona 2, the Identified User Types table, and the Core Features table; completed consistently across the rest of the document (Flow sections, Security summary, Suggestions, Problems, and Open Decisions) in a follow-up pass — see below.

* Persona 1's revenue want rewritten from referral-fee income to “system onboarding operators and training their IT (Persona 8\) personnel.”

* Persona 2 (Super Admin) wants rewritten: “refer incoming end-users to Contacts and earn lawyer onboarding and platform training fees” replaces the referral-fee want; the invoice/referral-fee-issuance want was removed.

* Persona 5 (End-user) wants expanded: added “meet the lawyer through an online video call” and “able to share documents or share screen with lawyer during video conference,” reflecting the Conferencing feature update below.

* Core Features table: Conferencing description expanded to “video call and document (Word doc) collaboration capability … using WebRTC and Quill JS,” with status changed to Basic Implementation.

* Core Features table: several statuses updated to reflect current build state — Super Admin Dashboard, Host Roster Management, and Contact Lawyer Dashboard now show Basic/Partial Implementation instead of Not Started; Payment Layer status appended with “(Under Revamping Status — Front End only)”.

* Contact Lawyer — Ongoing Use flow: added a new Management Tab bullet (“a much more comprehensive view on on-going cases, availability, and other management features”) — scope and design still to be specified.

* Marmot protocol link in Resources changed from https://github.com/parres-hq/marmot to https://github.com/marmot-protocol/marmot — flagged for verification in the next revisioning pass, since the earlier-cited repository was parres-hq/marmot.

* Persona 8 (Host Tech Admin / Head Tech Admin) revised to add onboarding duties, per boss comment: (1) receives direct training from the MIL - Online maintainer team on installing, configuring, and maintaining the Host instance — the technical counterpart to Persona 1's training-fee revenue; (2) onboards new Contact Lawyers technically (account creation, document upload, liveliness-check troubleshooting, confirming access post-approval); (3) onboards new Tech Admin hires (account creation and verification walkthrough).

* Added a new Open Decisions item flagging that the Super Admin Onboarding flow (Proposed / Identified Flow) still describes the maintainer's onboarder walking the Super Admin personally through technical setup — this now conflicts with Persona 8's revised ownership of that training. Not yet reconciled in the Flow section; flagged for the next revisioning pass.

* Added FOSS acknowledgment to the Maintainer row in Identified User Types, per boss comment: the MIL - Online codebase is confirmed Free and Open Source Software, consistent with the WordPress/Mastodon analogies in Concept Inspiration. Specific license (MIT vs. AGPL, discussed against the Marmot MDK's MIT license) is deliberately deferred — added as a new Open Decisions item flagged as a pre-production blocker, not required for Version 0 development.

* Completed the “Super Lawyer” → “Super Admin” rename across the remaining flow sections and headings (Super Lawyer Onboarding → Super Admin Onboarding, Super Lawyer — Ongoing Use → Super Admin — Ongoing Use), the Security summary, Suggestions, Problems / Known Risks, and Open Decisions. The historical Rev. 3 → Rev. 4 changelog bullets earlier in this Appendix intentionally retain “Super Lawyer” since they describe the terminology as it stood at that point in time.

* Geolocated the public-holiday calendar overlay, per boss comment: Nager.Date now supplies holidays based on each user's locale rather than being hardcoded to the Philippines, updated in the Core Features Calendar row, the Contact Lawyer Dashboard card, and the Calendar Page description. Added a new Open Decisions item on which location signal to use — reusing the end-user Feed flow's browser Geolocation API, or the stored profile geohash — plus fallback behavior for countries Nager.Date does not cover. Defaults to the Philippines until resolved.

* Removed ongoing-case/end-user counts and the income chart from the Super Admin Dashboard cards, per boss comment (“ultimate privacy”). Dashboard now shows only Contact count, applicant-lawyer queue, and unverified-lawyer count. Flagged the resulting inconsistency with Persona 2's existing wants (tracking bookings/invoices/income across Contacts) and the Lawyer Management Tab (still shows per-Contact invoice detail) as a new Open Decisions item — not reconciled, since the comment's scope was the Dashboard cards specifically.

* Simplified the Contact Lawyer Onboarding verification-document list, per boss comment: dropped the separate “IBP record” upload item, since the affidavit already contains the Contact's Integrated Bar of the Philippines (IBP) number — government-issued identification and affidavit now suffice. The IBP Verification Integration item in Problems / Known Risks is unaffected, since it still describes verifying that IBP number against the third-party endpoint, independent of where the number comes from. Also renamed “Artificial Intelligence-assisted liveliness check” to “Machine Learning (ML)-assisted liveliness check,” per boss comment, matching the actual face-api.js-based implementation more precisely than the broader “AI” label.

* Added a new Open Decisions item, per boss comment: client-controlled case-data storage via browser IndexedDB / local SQLite, with no shared server-side case-file table, as an alternative to the current “case data lives on the Host operator's PostgreSQL” model. Flagged open questions: durability of browser storage, cross-device sync, reconciling separate end-user/lawyer copies into one case record, and lawyers' own record-keeping obligations. Not adopted — the existing “Full-decentralization of end-user case data” item in Explicitly Out of Scope stands as-is, now with a cross-reference to this Open Decision.

* Rewrote the “NIP-52 as the source of truth for bookings” bullet (Explicitly Out of Scope) per boss comment: Postgres remains the sole commit authority, but a booked slot's NIP-52 availability event (kind 31922/31923) is now explicitly re-published on booking, so external NIP-52 clients and MIL - Offline see accurate availability even though they never participate in the commit decision. Added a new Open Decisions item on the sync timing (synchronous vs. asynchronous/best-effort re-publish) — leaning async/best-effort but not yet decided.

* Resolved the Calendar UI library choice, previously an Open Decision. Added a new “Calendar Library Decision (Resolved)” subsection under Core Features with a react-big-calendar vs. FullCalendar comparison table and a discussion of where LLM-assisted development sits in the decision (lowers the cost of hand-writing UI code, but does not reduce the correctness risk in timezone math, recurring-event edge cases, or accessibility semantics — those still need dedicated test coverage regardless of code origin). Decision: react-big-calendar, given it is a zero-cost existing dependency sufficient for Version 0's single-Contact calendar scope. NIP-52 write support ships in reduced scope for the same release — publish availability plus accept kind 31925 RSVPs as informational only; every Lightning-payment-linked booking still resolves exclusively through the Postgres slot lock. Removed the now-resolved “Calendar UI library choice” and “Unused react-big-calendar dependency” Open Decisions items; timezone handling and Postgres↔NIP-52 identifier mapping remain open. Updated the Core Features Calendar row and the Explicitly Out of Scope section to cross-reference the new subsection. Target: end of September, informed by a 5-full-time-engineer team split across Core Features tracks.

* Corrected two stale references carried over from earlier drafts: the Resources → Companion documents backend-stack description updated from “Rust with Axum” to “Rust with Actix Web”; and the Security section's two cross-references to the companion Security document updated from “Rev. 4 Draft, v3” to “Rev. 4 Draft, v4” (the current, Actix Web-corrected version).

* This Appendix A previously described changes from Rev. 3 to Rev. 4\. It has been retitled and rewritten to describe changes from the approved Rev. 4 draft to this Rev. 6 working draft. Further terminology and business-model comments are pending review and will be incorporated in the next revisioning pass.

