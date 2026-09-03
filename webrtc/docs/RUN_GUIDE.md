# 🚀 EXECUTION GUIDE - Complete Setup & Run

Follow these steps **in order** to set up and run the entire system.

---

## PHASE 1: Prerequisites Check (5 minutes)


### Check 1: Node.js (v22.22.0)
```bash
node --version
npm --version
```
**Expected:** Node v22.22.0 (pinned in .nvmrc)

**If missing:** Download from https://nodejs.org/

---

### Check 2: Rust (1.92.0)
```bash
rustc --version
cargo --version
```
**Expected:** rustc 1.92.0

**If wrong version:**
```bash
rustup install 1.92.0
rustup default 1.92.0
rustc --version  # Verify
```

---

### Check 3: PostgreSQL Database
```bash
psql -h <machine-ip> -U auto_admin -d auto_db -c "SELECT 1"
```
**Expected:** "1" (password will be prompted, use the one from .env)

**If fails:** Database not accessible at <machine-ip>:5432

---

### Check 4: BTCPay Server
```bash
curl -I http://<machine-ip>
```
**Expected:** HTTP response (302 is normal)

**If fails:** BTCPay not accessible at <machine-ip>

---

### Check 5: Docker (Optional, for testing)
```bash
docker --version
docker compose version
```
**Expected:** Docker 29.5+, Docker Compose 2+

---

## PHASE 2: Frontend Setup (10 minutes)

### Step 1: Navigate to webrtc directory
```bash
cd <repo-root>/webrtc
```

---

### Step 2: Set Node.js version
```bash
cat .nvmrc  # See which version is pinned
nvm install
nvm use
```

---

### Step 3: Verify .env exists
```bash
cat .env
```

**Should have these variables:**
```
VITE_API_URL=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000/peerjs
VITE_PAYWALL_SERVER_URL=http://localhost:8084
JWT_SECRET=<ask team>
```

**If .env is missing or incomplete, create it:**

> **This one `webrtc/.env` file serves both the frontend and the Rust backend** (`src-rust/.env`
> is a symlink to it). `DATABASE_URL`, `AUTODRAFTER_SECRET`, and `CHAT_ENCRYPTION_KEY` are
> **required — the backend panics at startup without them.** See `webrtc/.env.example` for the
> full, current list; the block below is the minimum to get everything running.

```bash
cat > .env << 'EOF'
VITE_API_URL=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000/peerjs
VITE_PAYWALL_SERVER_URL=http://localhost:8084
JWT_SECRET=<ask team>
USE_HTTPS=true
AWS_REGION=ap-southeast-1

# Required — backend panics at startup without these:
DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/auto_db
AUTODRAFTER_SECRET=<64-char hex secp256k1 private key — ask team>
CHAT_ENCRYPTION_KEY=<shared 64-char hex — ask team>
EOF
```

---

### Step 4: Install npm dependencies
```bash
npm install
```

**Expected output:**
```
added XXX packages in XXm
```

**This installs:**
- React 18
- TypeScript
- Vite 6
- React Router
- Zustand
- WebRTC libraries (Simple-Peer, PeerJS)
- Real-time collab (Quill, Yjs)
- And many more...

---

### Step 5: Generate HTTPS certificates
```bash
# First, install mkcert (macOS: brew install mkcert, Linux: apt-get install mkcert)
# Then run:
mkcert -install
mkcert localhost 127.0.0.1 ::1
```

**Expected:**
```
Created a new local CA
Created a new certificate valid for 825 days
The certificate is at "localhost+2.pem" and the key at "localhost+2-key.pem"
```

---

## PHASE 3: Rust Backend Setup (10 minutes)

### Step 1: Navigate to src-rust
```bash
cd <repo-root>/webrtc/src-rust
```

---

### Step 2: Verify Rust version
```bash
rustc --version  # Must be 1.92.0
```

---

### Step 3: Build entire workspace
```bash
cargo build --workspace
```

**Expected:**
```
   Compiling src-rust v0.1.0
   Compiling paywall v0.1.0
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2m 45s
```

**First build takes 2-3 minutes. Subsequent builds are faster.**

---

### Step 4: Verify compilation succeeded
```bash
echo $?  # Should output: 0
```

---

## PHASE 4: Running All Services

**Open 4 separate terminal windows/tabs**

---

### Terminal 1: Frontend Development Server

```bash
cd <repo-root>/webrtc
npm run dev
```

**Expected output:**
```
➜  local:   https://localhost:5173/
➜  press h + enter to show help
```

✅ **Frontend ready at:** https://localhost:5173

---

### Terminal 2: Rust Backend API

```bash
cd <repo-root>/webrtc/src-rust
cargo run
```

**Expected output:**
```
Server running on 0.0.0.0:6969
Database connected
```

✅ **Backend API ready at:** https://localhost:6969

---

### Terminal 3: Paywall Server

```bash
cd <repo-root>/webrtc/src-rust
cargo run -p paywall
```

**Expected output:**
```
🚀 Lightning Paywall running at http://localhost:8084
💰 Platform fee: 10.0%
🏦 Platform wallet: regtest@<machine-ip>
₿  BTCPay Server: http://<machine-ip>
🏪 BTCPay Store: <ask team>

🚀 BTCPay On-chain Forwarder started
⏱️  Check interval: 60 seconds
```

✅ **Paywall ready at:** http://localhost:8084

---

### Terminal 4 (Optional): Yjs WebSocket Server

```bash
cd <repo-root>/webrtc
npm run yjs
```

**Expected:**
```
Y WebSocket Server running on ws://localhost:1234
```

✅ **Yjs ready at:** ws://localhost:1234

---

## PHASE 5: Verify Everything Works

### Check 1: Frontend Accessibility
```bash
# Open browser
curl -k https://localhost:5173 | head -20
```
**Should return HTML (will have CORS errors in curl, but browser works fine)**

---

### Check 2: Backend API
```bash
curl -k https://localhost:6969/health 2>/dev/null | jq .
```
**Expected:** `{"status":"ok"}` or similar health check response

---

### Check 3: Paywall API
```bash
curl http://localhost:8084/generate-invoice?lawyer_id=1 | jq .
```
**Expected:** JSON response with invoice data

---

### Check 4: Database Connection
```bash
psql -h <machine-ip> -U auto_admin -d auto_db -c "SELECT COUNT(*) as user_count FROM users;"
```
**Expected:** A number

---

## PHASE 6: Testing (Optional)

### Run Frontend Tests
```bash
cd <repo-root>/webrtc
npm test
```

---

### Run Rust Tests
```bash
cd <repo-root>/webrtc/src-rust
cargo test --workspace
```

---

### Run Paywall Tests Only
```bash
cd <repo-root>/webrtc/src-rust
cargo test -p paywall
```

---

## PHASE 7: Manual API Testing (Postman)

### Import Postman Collection
1. Open Postman (https://www.postman.com/)
2. Click **Import** → **Upload Files**
3. Select all files under `<repo-root>/webrtc/postman/collections/`
4. Click **Environments** (gear icon) → **Import**
5. Select `<repo-root>/webrtc/postman/environment.json`
6. Select environment from dropdown
7. Send test requests

---

## 🎯 Success Checklist

After all phases complete, verify:

- [ ] Frontend loads at https://localhost:5173
- [ ] Backend API responds at https://localhost:6969
- [ ] Paywall server running on http://localhost:8084
- [ ] Can generate invoice: `curl http://localhost:8084/generate-invoice?lawyer_id=1`
- [ ] Can check payment: `curl http://localhost:8084/check-payment?invoice_id=1`
- [ ] Database connected and accessible
- [ ] BTCPay server reachable
- [ ] Tests pass (`cargo test --workspace`)

---

## 🚨 Common Issues & Fixes

### Issue: "Port 5173 already in use"
```bash
lsof -i :5173
kill -9 <PID>
npm run dev  # Try again
```

---

### Issue: "Port 6969 already in use"
```bash
lsof -i :6969
kill -9 <PID>
cargo run  # Try again
```

---

### Issue: "Port 8084 already in use"
```bash
lsof -i :8084
kill -9 <PID>
cargo run -p paywall  # Try again
```

---

### Issue: "npm install fails"
```bash
rm -rf node_modules package-lock.json
npm install
```

---

### Issue: "cargo build fails"
```bash
cargo clean
cargo build --workspace
```

---

### Issue: "Database connection refused"
```bash
# Verify password is correct in .env (there is no root-level .env — the backend
# reads webrtc/.env directly, via a src-rust/.env symlink)
grep DATABASE_URL <repo-root>/webrtc/.env

# Test with psql
psql -h <machine-ip> -U auto_admin -d auto_db -c "SELECT 1"
```

---

### Issue: "BTCPay not reachable"
```bash
curl -I http://<machine-ip>
# Should return HTTP response

ping <machine-ip>
# Should respond with ping
```

---

## 📚 Documentation Files

| File | Purpose |
|------|---------|
| **COMPLETE_SETUP_GUIDE.md** | Detailed setup with explanations |
| **payments/PAYWALL_SETUP.md** | Paywall server configuration |
| **historical_docs/NEW_CHANGES.md** | Summary of changes made |
| **README.md** | Project overview |

---

## 📞 Need Help?

**If something doesn't work:**

1. Check the error message carefully
2. Verify prerequisites (Node, Rust, DB, BTCPay)
3. Check .env files have correct values
4. Try the fix in "Common Issues & Fixes" section
5. Check the detailed guides above

---

## ✅ Ready to Start?

**Quick command to verify all is ready:**

```bash
echo "=== Node ===" && node --version && \
echo "=== Rust ===" && rustc --version && \
echo "=== Database ===" && psql -h <machine-ip> -U auto_admin -d auto_db -c "SELECT 1" && \
echo "=== BTCPay ===" && curl -s -I http://<machine-ip> | head -1
```

If all above show ✅, you're ready to follow Phases 2-4 above!

