# MoreInLaw

A document and collaboration platform for law firms. Lawyers and clients meet over video, write
documents together in real time, chat privately, book consultations and pay in Bitcoin. Staff use
a shared dashboard to approve lawyers and review legal-aid applications.

Built with **React** and **Rust**. Sign-in is a keypair, not a password, and the private chat is
end-to-end encrypted.

Those who have less in the Philippines should have more in law.

## Start your organization's instance

This repository, **More-In-Philippines**, is the copy of MoreInLaw that an organization forks to
run its own instance. It is generated from MoreInLaw's own repository, with the parts only
MoreInLaw's maintainer instance uses left out (the organization registry and the Android download
ledger). Every other feature, including your own branding, is here.

1. Fork this repository on gitworkshop.
2. Follow [`webrtc/docs/host-setup.md`](./webrtc/docs/host-setup.md) to configure the server, and
   [`docs/deployment/DEPLOYMENT.md`](./docs/deployment/DEPLOYMENT.md) to deploy it. A new database
   starts from `webrtc/db/prod-schema.sql`.
3. Set your organization's name, colours and logo in the Host Dashboard under Branding.
4. Apply to the MoreInLaw directory: [`webrtc/docs/badges/host-setup.md`](./webrtc/docs/badges/host-setup.md),
   step 3.

New releases arrive as one commit on `main`, "release from MoreInLaw <commit>". Merge it into your
fork to update.

This repository has no `db/migrations`: a release does not update a database you already run.
Start it, or rebuild it, from `webrtc/db/prod-schema.sql`.

> ## 📖 The real documentation is one level down
>
> This page is a landing page. Setup, architecture, testing and every feature live in:
>
> ### 👉 [`webrtc/README.md`](./webrtc/README.md)
>
> Start there to build and run the app.

## How it fits together

![MoreInLaw architecture: the browser app, the Rust backend and its database, and the side services for documents, video, payments, relays, tickets and files](webrtc/docs/architecture.svg)

## Repository layout

```text
MIL-Online/
├── webrtc/               # the app: React frontend, Rust backend, paywall. Work happens here.
├── db/migrations/        # numbered SQL migrations, shared across branches
├── docs/                 # feature write-ups with screenshots
└── .ngit/                # CI, error-handling rules, PR and issue conventions
```

> 📁 **Every command runs from `webrtc/`.** Running `npm` from this folder fails with "no
> package.json found".

## What runs where

| Process | Port | Job | If it stops |
|---|---|---|---|
| Vite (frontend) | 5173 | Serves the React app | Nothing loads |
| Yjs server | 1234 | Syncs shared documents | Editing stops; video and chat keep working |
| PeerJS server | 9000 | Introduces video peers | New calls cannot start |
| Rust backend | 6969 | API, database, login | API calls fail |
| Paywall | 8084 | Bitcoin payments | Payments fail; nothing else does |

`npm run dev`, from `webrtc/`, starts all five.

## License

No licence has been granted yet: there is no `LICENSE` file, so all rights are reserved. The plan
is to release MoreInLaw under the MIT License. [`docs/OPEN_SOURCE_LICENSE_AUDIT.md`](./docs/OPEN_SOURCE_LICENSE_AUDIT.md)
lists what has to be done first.

## Links

- **Setup and full docs**: [`webrtc/README.md`](./webrtc/README.md)
- Feature docs by area: [`webrtc/docs/`](./webrtc/docs/)
- Superseded docs, kept for history: [`webrtc/docs/historical_docs/`](./webrtc/docs/historical_docs/README.md)
- API testing standards: [`webrtc/postman/README.md`](./webrtc/postman/README.md)
- The phone app that pairs with this one: [MoreInLaw - Offline](https://github.com/main-dev-gh/MIL-Offline)
