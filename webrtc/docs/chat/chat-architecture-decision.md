# Chat System Architecture: Decision Memo

**Audience:** Decision-maker (attorney / product owner)
**Purpose:** Explain how the client-lawyer chat should be built for the long term, in plain language, and ask for the one decision only you can make.
**Status:** For review.

> **How to read this document:** it contains diagrams. View it on GitHub or in the VS Code Markdown preview so the diagrams render as pictures. If you would prefer a PDF with the diagrams baked in, we can export one on request.

---

## 1. The goal

Our guiding philosophy is **"local and secure."** That is the right instinct. This memo makes sure we apply it correctly, because there is one technical fact about chat that, if missed, leads us to a design that quietly does not work.

By the end, the recommendation will honor "local and secure" literally, and there is only **one decision** I need from you.

---

## 2. The one fact that drives everything

There are two different things that are easy to confuse:

- **A database file** (for example SQLite, which was suggested for "on each device"). This is a file sitting on a phone or computer. It is opened only when our app is running. When the app is closed, that file is asleep. It has no address on the internet. **Nothing can reach it.**
- **A server.** This is a program that is always awake on an always-on machine, with a known address, listening for incoming messages at all hours, ready to accept mail for people who are not currently around.

A simple picture:

- **SQLite on a phone is like a filing cabinet inside your locked apartment.** Great for storing your own papers. But if you are out, no one can get in to drop off a document for you. There is no one home to receive it.
- **A server is like a front desk that is staffed 24/7.** It accepts deliveries addressed to you even when you are away, holds them, and hands them over when you return.

```mermaid
flowchart LR
    Sender["Sender's app<br/>(wants to deliver a message)"]
    subgraph Device["📱 Phone with SQLite - a FILE"]
        A["Only awake when the app is open<br/>No address on the internet<br/>Cannot answer the door"]
    end
    subgraph Server["🏢 Always-on server - we own it"]
        B["Awake 24 hours a day<br/>Has an address<br/>Accepts messages anytime"]
    end
    Sender -->|"can always reach"| Server
    Sender -.->|"cannot reach a closed app"| Device
```

**Why this matters for chat:** the two people in a conversation are almost never online at the exact same second. So a message has to be able to **wait somewhere reachable** until the recipient comes back. Only an always-on server can do that. Here are the real situations.

### Scenario A - Recipient is offline overnight

The lawyer sends a message at 11:40 PM. The client's phone is off.

**Without a server (device-only): the message has nowhere to go.**

```mermaid
sequenceDiagram
    participant L as Lawyer's phone
    participant C as Client's phone (OFF)
    Note over L,C: 11:40 PM
    L->>C: "Your hearing moved to Monday"
    Note over C: Phone is off - no one home to receive
    C--xL: Cannot be delivered
    Note over L: Message stuck on the lawyer's phone
```

**With our always-on server: it waits, then delivers.**

```mermaid
sequenceDiagram
    participant L as Lawyer's phone
    participant S as Our server (always on)
    participant C as Client's phone
    Note over L,C: 11:40 PM - client's phone is OFF
    L->>S: "Your hearing moved to Monday"
    S-->>S: Stores it safely (encrypted)
    Note over C: 7:15 AM - client opens the app
    C->>S: Any messages for me?
    S->>C: Delivers the message
    C-->>C: Saves a local copy on the device
```

### Scenario B - They are never online at the same time

The client messages at lunch; the lawyer only checks at night. With device-to-device only, they would never connect. The server bridges them across time.

```mermaid
sequenceDiagram
    participant C as Client (online at noon)
    participant S as Our server (always on)
    participant L as Lawyer (online at night)
    Note over C: 12:30 PM
    C->>S: "Can we reschedule?"
    S-->>S: Holds the message
    Note over L: 9:00 PM
    L->>S: Any messages for me?
    S->>L: Delivers "Can we reschedule?"
```

### Scenario C - Client gets a new phone after losing the old one

If messages lived only on the old phone, the history is gone. A server copy lets it be restored.

```mermaid
sequenceDiagram
    participant Old as Old phone (lost)
    participant S as Our server
    participant New as New phone
    Note over Old: In a device-only design, history lived ONLY here
    Old--xNew: Lost phone = lost history (device-only)
    Note over New: With our server, the history is safe:
    New->>S: Log in on the new device
    S->>New: Re-delivers the conversation history
    New-->>New: Restores the local copy
```

**Conclusion:** even the most minimal, most private design still needs an always-on server in the middle. The real question is not "server or no server." It is **"how much does the server hold, and who controls it."**

---

## 3. "Local" means two different things (and we can have both)

- **Local meaning A: the data lives on the user's device.** This is achievable. We can keep a copy of messages on each phone/computer.
- **Local meaning B: the data lives on infrastructure we own and control,** not on third parties. **Our current server is already this.** It runs on our own network, not in anyone's public cloud, and never on public message relays.

So "local" is not "device versus server." We can have the data on the device **and** on our own controlled server. That combination has a name: **local-first.**

A myth worth correcting: "on the device" is not automatically "more secure." A lost or stolen phone is one of the biggest real-world leak risks. An encrypted server that we control is strong, and it is recoverable.

---

## 4. The realistic options

| Option | Where messages live | Do we control it? | Can the firm read them (for compliance)? | Data on the device? | Effort |
|---|---|---|---|---|---|
| **A. Server of record (what we have now)** | Our own encrypted server | Yes | Yes | Optional | Done |
| **B. Local-first (recommended)** | On each device **and** our own encrypted server | Yes | Yes (if we keep the key) | Yes | Add-on |
| **C. End-to-end (our server as a dumb relay)** | On each device; server only briefly holds encrypted messages | Yes | **No** | Yes | Larger |
| **D. Public Nostr relays (NIP-17)** | On strangers' public servers | **No** | No | Via app | Rejected |

Why **D is rejected:** it puts privileged client communications on public servers we do not control. We cannot guarantee the messages are kept, cannot guarantee where in the world they are stored, and cannot enforce deletion or retention. Even the newer "private" version of that protocol (NIP-17) improves privacy but still leaves storage on servers we do not control, and it also removes the firm's ability to read messages. It does not fit a law practice.

---

## 5. What it costs

This is often the worry, so here is the exact arithmetic, with every fixed number taken from the official PostgreSQL documentation, the encryption standard (RFC 5116), and published hardware benchmarks. Sources are listed in the appendix.

### How big is one stored message?

We deliberately use a **generous "long message"** for this estimate: a **280-character** message (the length of a post on X/Twitter). Ordinary chat messages are far shorter. Plain English text is about 1 byte per character.

| Part of the stored row | Bytes | Why |
|---|---|---|
| Fixed fields: id (8) + conversation id (8) + sender (4) + recipient (4) + version (2) + 3 timestamps (8 each = 24) | 50 | PostgreSQL fixed type sizes |
| The encrypted message text: 280 characters + 16-byte security tag, plus a 4-byte length marker | 300 | RFC 5116 + PostgreSQL `bytea` |
| The one-time random value (nonce) used by the encryption: 12 bytes + 1-byte length marker | 13 | RFC 5116 + PostgreSQL `bytea` |
| Row bookkeeping (record header, alignment, page pointer) | ~28 | PostgreSQL row layout |
| Search indexes (so the app can look up a conversation quickly) | ~56 | PostgreSQL row layout |
| **Total for one long message** | **~447 bytes (~0.45 KB)** | |

So even a long message is under **half a kilobyte**. We round up to **0.5 KB per message** as a safe planning number. A typical short message ("Sounds good, see you Monday") is closer to **0.2-0.3 KB**.

**Key point about encryption and cost:** encrypting a message adds only **28 bytes** to it (a 16-byte security tag and a 12-byte nonce). Encryption is **not** what drives storage cost. The only thing that matters is how many messages there are.

### How much per year?

| Messages per day | Messages per year | Storage added per year (at 0.5 KB each) |
|---|---|---|
| 1,000 | ~365,000 | **~178 MB** |
| 10,000 | ~3.65 million | **~1.7 GB** |
| 100,000 | ~36.5 million | **~17 GB** |

Even at a very heavy **100,000 messages per day**, the chat adds about **17 GB per year**, which our server handles comfortably (this is smaller than what the app already stores for document images). Realistic early volumes are a few hundred megabytes per year.

### Speed and money

- **Speed:** modern processors encrypt at roughly **2,000-3,000 MB per second per CPU core** (hardware-accelerated AES). Encrypting one message takes **well under a microsecond**; an entire year at 100,000 messages a day adds up to only a few seconds of total processing time. You will never notice it.
- **Money (our setup):** the database runs on our **own server**, which we already operate and back up for the rest of the app, so the added cost of chat is **effectively zero**.
- **Money (if we ever used a rented cloud database):** storage runs about **$0.10-0.30 per GB per month**, so even tens of gigabytes would cost only a **few dollars a month**.
- **The one thing to avoid:** storing **files** (images, PDFs, voice notes) inside the database, which are thousands of times larger than text. We keep files in our existing file storage (S3) and store only a small reference in the chat record.

---

## 6. Recommendation: local-first

**Keep our own encrypted server as the always-on backbone, and add a copy of messages on each device.**

```mermaid
flowchart LR
    subgraph D1["📱 Client device"]
        SQ1["Local copy<br/>(SQLite / IndexedDB)"]
    end
    subgraph SRV["🏢 Our own server - we control it"]
        WS["Encrypted connection<br/>(WebSocket)"]
        PG[("Encrypted database<br/>system of record")]
        WS --- PG
    end
    subgraph D2["💻 Lawyer device"]
        SQ2["Local copy<br/>(SQLite / IndexedDB)"]
    end
    SQ1 <-->|"encrypted sync"| WS
    SQ2 <-->|"encrypted sync"| WS
    PG -. "never" .-> X["❌ Public third-party relays"]
```

- Messages live **on the device** (your "local" wish), so they load instantly and can be read offline.
- Our **own, controlled, encrypted server** is the always-on middle that guarantees delivery (even when one person is offline), keeps a durable copy, and lets a user recover their history on a new phone.
- Nothing goes to public or third-party servers. The data stays on our infrastructure and, additionally, on our users' devices.

This satisfies "local and secure" in the fullest sense, and it is an **addition to what we already built, not a rewrite.** The work done so far (the encrypted server) is the foundation; local-first puts a device-side copy on top of it.

---

## 7. The one decision we need from you

Everything above is settled except this single fork, which is a policy choice, not a technical one:

- **Option 1 - The firm can read messages (recommended for a law practice).** Messages are encrypted, but our server can decrypt them when needed. This enables compliance, audit, record-keeping, and recovering a client's history. This is what the current system already supports.
- **Option 2 - No one but the two participants can read messages (end-to-end).** Maximum privacy: not even the firm can read the messages. The cost is that we **lose** the ability to review or retain records for compliance, and if a user loses their phone, that history may be gone for good.

Most law practices need Option 1 because of record-keeping and privilege obligations. But this is your call, and it is the only thing blocking us from finalizing the long-term design.

---

## 8. What does not change either way

- **Login and identity** (the Nostr keypair / npub) are unaffected. This decision is only about how chat messages are stored and delivered.
- **The data stays on our infrastructure** (and, with local-first, also on the user's device). It never goes back to public, third-party servers.

---

## 9. On WebSockets and the suggested libraries (why the transport is the secondary question)

The focus on WebSockets is well placed: **WebSockets are exactly what make our chat "local."** They carry messages in real time over **our own server**, instead of through public Nostr relays or the old NIP-04 method. And we have **already built this** - the WebSocket layer is in place and working today, reusing machinery our backend already had.

### How our WebSockets are actually built (from scratch, or with libraries?)

**Short answer: we did not build the WebSocket protocol from scratch.** We use **mature, widely-used Rust libraries** to do the hard, low-level work, and we wrote only our own chat logic on top.

A useful analogy: we installed a **proven, off-the-shelf engine** (the library) and built our vehicle around it, instead of machining the engine from raw metal. This is the safe, standard professional approach: far less custom code, fewer bugs, and the protocol code is already battle-tested by many other companies in production.

One clarification on "Rust standard libraries": Rust's built-in standard library does **not** include WebSockets (no programming language ships WebSockets out of the box). The normal practice is to add a well-established library, and ours is **actix-web-actors**, which is part of the same `actix-web` framework the rest of our backend already runs on. So we did not pull in anything exotic; we reused our existing stack.

**The three layers (for the developers):**

```mermaid
flowchart TB
    L3["🟦 OUR CODE - websockets/chat.rs<br/>Tracks who is connected, encrypts + saves each<br/>message to Postgres, delivers it to the recipient.<br/>(modeled on the existing video_conference.rs)"]
    L2["⚙️ THE LIBRARY (not ours) - actix-web-actors 'ws'<br/>Does the WebSocket protocol for us:<br/>the connection handshake, message framing, ping/pong.<br/>Built on actix-http's WebSocket codec."]
    L1["🧱 FOUNDATION - Rust + Tokio async runtime<br/>Standard, industry-wide building blocks."]
    L3 --> L2 --> L1
```

Only the **top box is code we wrote.** The WebSocket protocol itself (the middle box) is the library's job, not ours.

**Developer reference - what each piece is:**

| Component | Version | Role |
|---|---|---|
| `actix-web-actors` (`ws` module) | 4.3.1 | Manages each WebSocket session; what our `chat.rs` is built on |
| `actix-http` (WebSocket codec) | 3.12.1 | Implements the actual WebSocket protocol (handshake, framing, ping/pong) |
| `actix` (actor model) | 0.13 | The "actor" pattern we use to track connections and route messages |
| `tokio` (async runtime) | 1.x | Runs everything concurrently (the standard Rust async engine) |
| **our `websockets/chat.rs`** | - | **The only chat code we wrote**: connect, encrypt + persist, deliver |

**About `tokio-tungstenite` (the first library the attorney linked):** it is an alternative low-level WebSocket library for a *different* stack (raw Tokio, without actix). It already exists in our project, but only **indirectly** - it is pulled in by another dependency (`warp`), not by our chat. Our chat does not use it. Switching our chat over to it would mean changing web frameworks for no real benefit, because `actix-web-actors` already gives us the same capability and matches the rest of the backend.

### WebSockets are already used across MoreInLaw - Online (quick fact)

WebSockets are not new to our app. They already power several live features:

- **Real-time document editing.** Many people editing one document at the same time.
- **Video call setup.** Connecting the video, audio, and screen share.
- **Live session presence.** Who is in a room, the waiting-room admit flow, and screen-share alerts.
- **Chat.** The new client-lawyer messaging (this document).

So adding chat over WebSockets reuses a technology the app already depends on.

### Quick Q&A: do all the WebSockets run at the same time?

**Question:** Could the chat feel slow because our WebSockets all run at the same time, or do they only run when a feature is actually being used?

**Answer (simple version):**

- They only run when the feature is being used. They do not all run at the same time.
- The chat connection opens only when you open a conversation, and it closes when you leave it.
- The document, video, and presence connections work the same way: each one opens only for its own screen.
- So several WebSockets running together is not the cause of chat slowness.
- The server is always ready to accept a connection, but a connection actually exists only while you are using that feature, and an idle, ready server uses almost no resources.
- If the chat ever feels slow, the more likely reasons are the brief setup when a connection first opens, the network speed to the server, or loading older messages. We can measure and tune those if needed.

### Transport versus data: the two layers

The important thing to see is that a chat system has **two separate layers**, and they answer two different questions.

```mermaid
flowchart TB
    subgraph T["🚚 Transport layer - WebSocket"]
        T1["How a message TRAVELS<br/>(the road and the delivery truck)<br/><br/>Status: already built and working<br/>Optimizing it: optional, can do later"]
    end
    subgraph D["🔐 Data layer - the messages themselves"]
        D1["WHERE messages are stored,<br/>WHO controls them, encryption at rest,<br/>retention, and cost<br/>(the vault)<br/><br/>Status: this is the real decision"]
    end
    T --> D
    D --> Q{{"The decision in Section 7<br/>lives here, not in transport"}}
```

A simple way to put it: **the WebSocket is the road and the delivery truck; the data strategy is the vault.** Buying a faster truck does not change who owns the vault, who can open it, or whether the letters survive. That is why transport is the *secondary* question: our truck already runs. The decisions that actually determine "local and secure," and the cost, are all in the vault.

### Where the four suggested libraries fit

| Library | What it actually is | Which layer | What adopting it would mean |
|---|---|---|---|
| **tokio-tungstenite** | A low-level Rust WebSocket library (the connection only; no storage, no encryption) | Transport | An **optional tune-up** of the truck we already run. Does not change the vault. Nice-to-have, not a priority. |
| **libsignal** (official Signal) | The Signal **end-to-end encryption** protocol (Double Ratchet). Not a WebSocket library. | Data / encryption | This is the **Option 2 (end-to-end)** path in Section 7: only the two participants can read messages, so **the firm could not read them** for compliance. |
| **signal-rs** (community) | An experimental, community-built full Signal client in Rust (small project; AGPL-3.0 license) | Data / encryption | Same end-to-end implication as above, plus two cautions: it is **experimental**, and its **AGPL license** can carry obligations to open-source our own code. |
| **matrix-rust-sdk** | A client SDK for the entire **Matrix** federated chat ecosystem (its own servers + built-in end-to-end encryption) | Whole ecosystem | A **much larger architectural change** (adopting Matrix's model), and also end-to-end. Heavier than we need for private 1:1 legal chat. |

Notice the pattern: of the four, only **tokio-tungstenite** is about transport. The other three are really **end-to-end-encryption or whole-ecosystem** choices. So they are not "WebSocket optimizations" at all - they are different ways of choosing **Option 2 in Section 7**, the path where not even the firm can read messages. They belong to the data decision, not the transport.

### Bottom line

Optimizing the transport (for example, with a different WebSocket library) is a **real but secondary, optional** improvement we can revisit later. It does not move the needle on "local and secure," and it does not affect cost. The decisions that matter, and the ones I need from you, are all in the **data layer**: keep the recommendation in Section 6 (local-first), and make the single choice in Section 7 (can the firm read messages, or fully end-to-end). Let us complete that picture first; transport tuning can come after.

---

## Appendix: Sources and methodology

**Method:** every fixed size below is taken directly from the vendor's own documentation or the relevant standard (these are not estimates). The only assumption is the message length, and we deliberately chose a long one (280 characters) and rounded every total upward, so the real cost is lower than stated.

| Figure used | Value | Source |
|---|---|---|
| Row header (per stored row) | 23 bytes (plus alignment) + 4-byte page pointer | PostgreSQL Documentation, "Database Page Layout" - https://www.postgresql.org/docs/current/storage-page-layout.html |
| smallint / integer / bigint sizes | 2 / 4 / 8 bytes | PostgreSQL Documentation, "Numeric Types," Table 8.2 - https://www.postgresql.org/docs/current/datatype-numeric.html |
| timestamp with time zone | 8 bytes | PostgreSQL Documentation, "Date/Time Types," Table 8.9 - https://www.postgresql.org/docs/current/datatype-datetime.html |
| Encrypted/binary field overhead | "1 or 4 bytes plus the actual binary string" | PostgreSQL Documentation, "Binary Data Types," Table 8.6 - https://www.postgresql.org/docs/current/datatype-binary.html |
| AES-256-GCM nonce (12 bytes) and tag (16 bytes); ciphertext = plaintext + 16 | 12-byte nonce, 16-byte tag | IETF RFC 5116, "An Interface and Algorithms for Authenticated Encryption" - https://www.rfc-editor.org/rfc/rfc5116 |
| AES encryption speed with hardware acceleration | ~2,000-3,000 MB/s per CPU core | Calomel.org, "AES-NI SSL Performance" - https://calomel.org/aesni_ssl_performance.html ; OpenSSL 3.x AES-256-GCM benchmark - https://medium.com/benchmarks-research-and-development/aes-256-gcm-in-openssl-3-x-2435424f3c6b |
| Cloud database storage pricing (illustrative) | ~$0.10-0.30 / GB-month | General managed-Postgres pricing range (e.g. AWS RDS / equivalent); used only for the "if we ever rented" comparison |
