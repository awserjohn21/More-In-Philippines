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
    * [Postman Setup](#postman-setup)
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
3. Postman & Newman test runner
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

<a id="postman-setup"></a>
### 👮 Postman


You can use Postman to manually test and explore the API endpoints. The project provides ready-to-use Postman files:

- **Collection:** `webrtc/postman/collection.json`
- **Environment:** `webrtc/postman/environment.json`

#### Importing Collection & Environment

1. **Open Postman** (desktop or web).
2. **Import the Collection:**
   - Click **Import** > **Upload Files** > select `collection.json`.
3. **Import the Environment:**
   - Click **Environments** (gear icon) > **Import** > select `environment.json`.
4. **Select the Environment** from the dropdown before sending requests.

#### Exporting Collection & Environment

1. Click the three dots (`...`) next to the collection or environment.
2. Select **Export**.
3. Choose the recommended format (v2.1 for collections).
4. Save the file for sharing or version control.

---

#### JWT Token Generation in Pre-request Script

This project uses a custom Postman pre-request script to generate a JWT token and set it as a cookie for authentication. The script is embedded in the collection and runs automatically before requests that require authentication.

**How it works:**

- The script generates a JWT token using the `CryptoJS` library and the secret from the environment variable `JWT_SECRET`.
- The payload includes fields like `sub`, `user_id`, `role`, and an expiration (`exp`).
- The JWT is signed using HMAC SHA256 and encoded in Base64url.
- The token is set as a cookie (`auth_token`) in the request header.

**Example Pre-request Script:**

```javascript
(function(){
  // Postman pre-request script to generate a JWT token and set it as a cookie
  const CryptoJS = require("crypto-js");
  // Define the payload for your JWT token
  const payload = {
    "sub": "123", 
    "user_id": 27,
    "role": "client",
    // "iat": Math.floor(Date.now() / 1000), // Unix timestamp (seconds)
    "exp": Math.floor(Date.now() / 1000) + 3600 // Optional: Add expiration (1 hour from now)
  };

  // Secret key for generating jwt token
  const secret = pm.environment.get("JWT_SECRET");

  // --- JWT Token Generation Logic ---
  // Convert the payload and header to Base64url strings
  const header = {
    "alg": "HS256",
    "typ": "JWT"
  };

  // Helper function to properly encode to Base64url
  function base64urlEncode(str) {
    return Buffer.from(str).toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedPayload = base64urlEncode(JSON.stringify(payload));

  // Create the signature input
  const signatureInput = `${encodedHeader}.${encodedPayload}`;

  // Use CryptoJS for HMAC SHA256 signing
  const signature = CryptoJS.HmacSHA256(signatureInput, secret);

  // ✅ FIXED: Proper Base64url encoding for signature
  const encodedSignature = CryptoJS.enc.Base64.stringify(signature)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  // Combine to form the final JWT token
  const jwtToken = `${encodedHeader}.${encodedPayload}.${encodedSignature}`;

  // --- Setting the Cookie ---
  // Define the cookie key and value
  const cookieKey = "auth_token";
  const cookieValue = jwtToken;

  // Set the cookie in the Postman environment variable
  // pm.environment.set(cookieKey, cookieValue);

  // Add the cookie to the request header
  pm.request.headers.add({
    key: "Cookie",
    value: `${cookieKey}=${cookieValue}`
  });
})();
```

> **Note:**
> - This approach is customized for the current setup. In the future, consider switching to the standard HTTP Authorization header for JWTs, which is more common and can be automated in Postman. This would be a major refactor.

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

