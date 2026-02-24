<a id="readme-top"></a>

# MIL - Online

Automatically generate legal documents such as pleadings, judicial affidavits, letters, and other court documents.

---

## 📑 Table of Contents

1. [📘 About The Project](#about-the-project) #TODO
2. [📡 Functional Capabilities](#functional-capabilities) #TODO
3. [🔒 Security Design](#security-design) #TODO
4. [⚙️ Setup](#setup)
    * [✅ Prerequisites](#prerequisites)
    * [🚀 Installation](#installation)
5. [🧪 Tests](#tests)
    * [Overview](#tests-overview)
    * [Testing Prerequisites](#tests-prerequisites)
    * [Local Integration Testing (Docker Compose)](#local-integration-testing)
    * [Simulating CI with Act](#simulating-ci-with-act)
    * [Database Updates & SQLx Cache](#database-updates-sqlx-cache)
    * [Testing Methods Summary](#testing-methods-summary)
6. [🗂️ File Tree](#file-tree) #TODO
7. [👤 Author](#author) #TODO
8. [🙏 Acknowledgments](#acknowledgments) #TODO
9. [🧾 Version History](#version-history) #TODO

---

<a id="setup"></a>

## ⚙️ Setup

<a id="prerequisites"></a>

### ✅ Prerequisites

Ensure the following are installed:

* **Node.js** (v18+ recommended)
* **Docker** (with Compose v2)
* **Rust** (for `src-rust` backend)
* **mkcert** (for HTTPS local development)
  👉 [https://github.com/FiloSottile/mkcert](https://github.com/FiloSottile/mkcert)

---

<a id="installation"></a>

### 🚀 Installation

#### 1️⃣ Clone the Repository

```sh
git clone https://github.com/main-dev-gh/MIL-Online.git
cd MIL - Online
```

---

#### 2️⃣ Configure Environment Variables

Navigate to the `webrtc` directory:

```sh
cd webrtc/
```

Create a `.env` file:

```env
DATABASE_URL=postgres://postgres:yourpassword@localhost:5432/your_db_name
JWT_SECRET_KEY=[redacted]
USE_HTTPS=true

VITE_API_URL=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000
VITE_PAYWALL_SERVER_URL=http://localhost:8084

AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_REGION=ap-southeast-1
```

---

#### 3️⃣ Generate mkcert Keys

```sh
mkcert -install
mkcert localhost 127.0.0.1 ::1
```

This generates:

* `localhost+2.pem` → Certificate
* `localhost+2-key.pem` → Private key

---

#### 4️⃣ Install Dependencies

**Frontend & Node backend:**

```sh
npm install
```

**Rust backend:**

```sh
cd src-rust
cargo build
```

---

#### 5️⃣ Start Services

**Frontend (inside `webrtc/`):**

```sh
npm run dev
```

**Rust backend (separate terminal):**

```sh
cd src-rust
cargo run
```

---

<a id="tests"></a>

## 🧪 Tests



<a id="tests-overview"></a>
### 1️⃣ Overview

This project uses **containerized integration testing** to validate:

* Database connectivity
* API behavior
* JWT authentication
* End-to-end request flow

Testing runs inside Docker using:

1. PostgreSQL 16
2. Rust backend (Actix Web)
3. Newman test runner
4. Act (local GitHub Actions simulation)

---

<a id="tests-prerequisites"></a>
### 2️⃣ Testing Prerequisites

#### Docker

```bash
docker --version
docker compose version
```

---

#### Rust

```bash
rustc --version
cargo --version
```

---

#### SQLx CLI

```bash
cargo install sqlx-cli --no-default-features --features postgres
```

Verify:

```bash
cargo sqlx --help
```

---

#### Act (Optional)



```bash
curl https://raw.githubusercontent.com/nektos/act/master/install.sh | sudo bash
```

Verify:

```bash
act --version
```

---

<a id="local-integration-testing"></a>
## 🐳 Local Integration Testing (Docker Compose)

### 1️⃣ Create Test Environment File

Under ```webrtc/```, create:

```
.env.test
```

Paste:
```env
USE_HTTPS=false
DATABASE_URL=postgres://test_user:test_pass@test-db:5432/auto_drafter_test
JWT_SECRET=[redacted]
POSTGRES_DB=auto_drafter_test
POSTGRES_USER=test_user
POSTGRES_PASSWORD=test_pass
```

---

### 2️⃣ Build Containers

```bash
docker compose build
```

---

### 3️⃣ Run Integration Tests

```bash
docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit
```

---

<a id="simulating-ci-with-act"></a>
## 🧪 Simulating CI with Act

### 1️⃣ Run Act

```bash
act push --secret-file webrtc/.env.test
```

This will:

* Simulate a `push` event
* Load secrets
* Run `.github/workflows/*.yml`
* Execute Docker-based tests
* Output CI-style logs locally

---

<a id="database-updates-sqlx-cache"></a>
## 🗄 Database Updates & SQLx Cache

After any schema change:

```bash
cd src-rust
cargo sqlx prepare
```

Updates:

```
.sqlx/
```

Required after:

* Adding tables
* Changing columns
* Updating constraints

Failure to update `.sqlx` may cause compile-time errors.

---

<a id="testing-methods-summary"></a>
## 📋 Testing Methods Summary

| Method         | Purpose                   | Command                                                                                    |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------ |
| Docker Compose | Local integration testing | `docker compose --env-file .env.test up --exit-code-from newman --abort-on-container-exit` |
| Act            | Simulate GitHub Actions   | `act push --secret-file webrtc/.env.test`                                                  |

---

