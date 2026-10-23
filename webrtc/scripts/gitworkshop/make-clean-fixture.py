#!/usr/bin/env python3
"""Write made-up copies of the CI fixture: dump.sql and the Postman collections.

    make-clean-fixture.py --real-dump webrtc/db/dump.sql \
        --real-postman webrtc/postman --out webrtc/ci/ngit \
        --allow webrtc/scripts/gitworkshop/made-up-allow.txt

Reads the real files and never writes to them. Writes <out>/db/dump.sql and
<out>/postman/collections/*.json with every row, id, status, date and amount
kept and every personal value replaced by a made-up one. The same real value
always becomes the same made-up value, in the dump and in Postman alike, so
joins and the collections' forged logins (npub + user id) still line up.
Values in the --allow file (the guard's own list of vetted made-up values)
are left as they are.

Exit 0: written. Exit 2: refused and nothing written: a text column that
COLUMNS does not classify, an nsec in the input, or an output path that
reaches into the real files' folders.
"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

# Every text-like column of a table that has rows must be listed: "keep" for
# values that identify no one (statuses, roles, enums), otherwise the kind of
# made-up value that replaces it. An unlisted one stops the script, so a new
# column cannot carry real data into the copy unnoticed.
COLUMNS = {
    "_sqlx_migrations": {"description": "keep", "checksum": "keep"},
    "users": {
        "npub": "npub", "lightning_contact": "text", "onchain_address": "text",
        "approval_status": "keep", "rejection_feedback": "text", "profile_pic_url": "image",
        "live_check_photo": "image", "btcpay_url": "url", "btcpay_store_id": "text",
        "btcpay_api_key_enc": "bytea", "nwc_connection_enc": "bytea", "bolt12_offer": "text",
    },
    "account_badges": {
        "npub": "npub", "badge_type": "keep", "badge_image": "image", "nostr_event_id": "hex",
    },
    "lawyer_badges": {"npub": "npub", "badge_image": "image", "nostr_event_id": "hex"},
    "admin_persona_profiles": {"role": "keep", "full_name": "name", "department": "text"},
    "user_invites": {
        "token_hash": "hex", "invited_role": "keep", "full_name": "name", "department": "text",
        "status": "keep",
    },
    "affidavit_screening_submissions": {
        "affidavit_key": "key", "id_card_key": "key", "full_name": "name", "country": "keep",
        "address": "text", "lawyer_registry_website": "url", "status": "keep",
        "reviewer_notes": "text", "selfie_key": "key", "generic_verification_state": "keep",
        "generic_verification_source_url": "url", "verified_registry_url": "url",
    },
    "screening_submissions": {"certificate_key": "key", "status": "keep", "reviewer_notes": "text"},
    "approval": {"document1": "key", "document2": "key", "status": "keep"},
    "audit_logs": {
        "category": "keep", "event_type": "keep", "severity": "keep", "actor_npub": "npub",
        "actor_role": "keep", "message": "text", "details": "json",
    },
    "btcpay_onchain_payments": {
        "btcpay_invoice_id": "text", "address": "text", "txid": "hex", "forward_txid": "hex",
        "forward_error": "text",
    },
    "calendar_events": {
        "status": "keep", "reason": "text", "event_type": "keep", "title": "text",
        "description": "text",
    },
    "chat_messages": {"content_ciphertext": "bytea", "content_nonce": "bytea"},
    "conversations": {},
    "host_github_config": {"repo_url": "url", "api_token_enc": "bytea"},
    "host_branding": {
        "product_name": "text", "accent_color": "keep", "sidebar_color": "keep",
        "highlight_color": "keep", "icon_key": "key", "logo_data_url": "image",
    },
    "invoices": {
        "lawyer_wallet": "text", "platform_wallet": "text", "user_invoice": "text",
        "user_payment_hash": "hex", "lawyer_invoice": "text", "lawyer_payment_hash": "hex",
        "forward_error": "text", "verify_url": "url", "direct_verification_method": "keep",
        "nip57_zapper_pubkey": "hex", "payment_tier": "keep",
    },
    "lawyer_cleanup_worker_config": {},
    "lawyer_time_slots": {
        "status": "keep", "reason": "text", "payment_tier": "keep",
        "lightning_payment_hash": "hex", "payment_proof_key": "key",
    },
    "persona_tab_permissions": {"role": "keep", "tab_key": "keep"},
    "refresh_tokens": {"token_hash": "uuid"},
    "rooms": {"room_name": "npub"},
    "split_payment_sessions": {
        "attorney_invoice": "text", "attorney_payment_hash": "hex", "attorney_wallet": "text",
        "attorney_verify_url": "url", "platform_invoice": "text", "platform_payment_hash": "hex",
        "refund_url": "url",
    },
    "support_tickets": {
        "title": "text", "body": "text", "reporter_role": "keep", "screenshot_key": "key",
        "log_text": "text", "severity": "keep", "diagnostic_context": "json",
        "attached_logs": "json", "github_issue_url": "url", "github_delivery_status": "keep",
        "github_last_error": "text", "target_repo": "keep",
    },
    "tickets": {"name": "text", "description": "text", "docs": "text", "image": "image"},
}

# Same threshold as the guard: shorter values ("Busy", "PH") also occur in
# ordinary SQL and test scripts, where replacing them would break the code.
MIN_TEXT_LEN = 8

NON_TEXT_TYPE = re.compile(
    r"^(integer|bigint|smallint|boolean|numeric|real|double precision|date|time|timestamp|interval)\b"
)
BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
SECP256K1_P = 2**256 - 2**32 - 977
NPUB = re.compile(r"npub1[02-9ac-hj-np-z]{58}")
NSEC = re.compile(r"nsec1[02-9ac-hj-np-z]{58}")
HEX64 = re.compile(r"(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])")
EMAIL = re.compile(r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
COPY_HEADER = re.compile(r"^COPY public\.(\w+) \((.*)\) FROM stdin;$")
CREATE_TABLE = re.compile(r"^CREATE TABLE public\.(\w+) \($")
COPY_ESCAPE = re.compile(r"\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)")
COPY_CHARS = {"b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}
PLACEHOLDER_IMAGE = (
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
    "YAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)
HEADER = (
    "-- Made-up CI fixture, written by webrtc/scripts/gitworkshop/make-clean-fixture.py\n"
    "-- from the real dump.sql: every personal value is made up; ids, statuses, dates and\n"
    "-- amounts are kept.\n"
)


class Refused(Exception):
    pass


def _uncopy(field):
    def one(m):
        esc = m.group(1)
        if esc[0] == "x":
            return chr(int(esc[1:], 16))
        if esc[0].isdigit():
            return chr(int(esc, 8))
        return COPY_CHARS.get(esc, esc)

    return COPY_ESCAPE.sub(one, field)


def _copy(value):
    return (value.replace("\\", "\\\\").replace("\n", "\\n")
            .replace("\r", "\\r").replace("\t", "\\t"))


def _bech32_polymod(values):
    gen = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
    chk = 1
    for v in values:
        top = chk >> 25
        chk = ((chk & 0x1FFFFFF) << 5) ^ v
        for i in range(5):
            if (top >> i) & 1:
                chk ^= gen[i]
    return chk


def _bech32_encode(hrp, data8):
    acc = bits = 0
    data = []
    for byte in data8:
        acc = (acc << 8) | byte
        bits += 8
        while bits >= 5:
            bits -= 5
            data.append((acc >> bits) & 31)
    if bits:
        data.append((acc << (5 - bits)) & 31)
    expanded = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    pm = _bech32_polymod(expanded + data + [0] * 6) ^ 1
    checksum = [(pm >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(BECH32[d] for d in data + checksum)


def _npub_to_hex(npub):
    acc = bits = 0
    out = bytearray()
    for ch in npub[5:-6]:
        acc = (acc << 5) | BECH32.index(ch)
        bits += 5
        if bits >= 8:
            bits -= 8
            out.append((acc >> bits) & 0xFF)
    return out.hex()


def _stream(label, length):
    out, i = "", 0
    while len(out) < length:
        out += hashlib.sha256(f"{label}/{i}".encode()).hexdigest()
        i += 1
    return out[:length]


def _varchar_limit(sql_type):
    m = re.match(r"character varying\((\d+)\)", sql_type or "")
    return int(m.group(1)) if m else None


class Faker:
    """Hands out made-up values; seeded by a counter, never by a real value."""

    def __init__(self, real_npubs, allowed=()):
        self.allowed = set(allowed)
        self.npubs = {}  # real npub -> made-up npub
        self.npub_hex = {}  # real npub's hex form -> made-up hex form
        self.emails = {}
        self.values = {}  # real value -> its first made-up value, for everywhere()
        # Keyed by kind too, and kept whole: a real value repeated in a uuid or
        # a varchar(10) column must still get a value that column accepts.
        self.by_kind = {}
        # Strings inside JSON, kept apart from `values` so everywhere() never
        # spreads them: they are often role or event names the schema also
        # spells out, in comments and CHECK lists.
        self.json_values = {}
        self.counts = {}
        self.taken = set(real_npubs)

    def _next(self, kind):
        self.counts[kind] = self.counts.get(kind, 0) + 1
        return self.counts[kind]

    def npub(self, real):
        # blossom.json's pre-signed tokens name their test keys and cannot be re-signed.
        if real in self.allowed:
            return real
        if real not in self.npubs:
            n, i = self._next("npub"), 0
            while True:
                digest = hashlib.sha256(f"made-up npub {n}.{i}".encode()).digest()
                x = int.from_bytes(digest, "big")
                # An x-only key is valid only on the curve, and the backend checks.
                if x < SECP256K1_P and pow((x**3 + 7) % SECP256K1_P, (SECP256K1_P - 1) // 2, SECP256K1_P) == 1:
                    fake = _bech32_encode("npub", digest)
                    if fake not in self.taken:
                        break
                i += 1
            self.npubs[real] = fake
            self.npub_hex[_npub_to_hex(real)] = digest.hex()
        return self.npubs[real]

    def email(self, real):
        if real in self.allowed:
            return real
        if real not in self.emails:
            self.emails[real] = f"made-up-{self._next('email')}@example.com"
        return self.emails[real]

    def value(self, kind, column, real, limit=None):
        if real == "" or real in self.allowed:
            return real
        if kind == "npub" and NPUB.fullmatch(real):
            return self.npub(real)
        key = (kind, real)
        if key not in self.by_kind:
            self.by_kind[key] = self._make(kind, column, real)
            self.values.setdefault(real, self.by_kind[key])
        return self.by_kind[key][:limit]

    def _make(self, kind, column, real):
        if kind in ("key", "image") and real.startswith("data:"):
            return PLACEHOLDER_IMAGE
        n = self._next(kind)
        if kind == "npub":
            # A test reads the npub prefix; the hyphen keeps it from being a key.
            return f"npub1made-up-{n}"
        if kind == "name":
            return f"Made-up Person {n}"
        if kind == "text":
            return f"Made-up {column} {n}"
        if kind == "url":
            return f"https://example.com/made-up/{n}"
        if kind in ("key", "image"):
            ext = re.search(r"\.[A-Za-z0-9]{1,5}$", real)
            return f"made-up/{n}{ext.group() if ext else ''}"
        if kind == "hex":
            return _stream(f"made-up hex {n}", len(real))
        if kind == "bytea":
            digits = len(real) - 2 if real.startswith("\\x") else 2 * len(real)
            return "\\x" + _stream(f"made-up bytes {n}", digits)
        if kind == "uuid":
            h = _stream(f"made-up uuid {n}", 32)
            return f"{h[:8]}-{h[8:12]}-4{h[13:16]}-8{h[17:20]}-{h[20:32]}"
        raise ValueError(f"unknown kind {kind!r} for {column}")

    def json(self, column, real):
        def walk(node):
            if isinstance(node, dict):
                return {k: walk(v) for k, v in node.items()}
            if isinstance(node, list):
                return [walk(v) for v in node]
            if isinstance(node, str):
                if NPUB.fullmatch(node):
                    return self.npub(node)
                if EMAIL.fullmatch(node):
                    return self.email(node)
                if node == "" or node in self.allowed:
                    return node
                if node not in self.json_values:
                    self.json_values[node] = self._make("text", f"{column} value", node)
                return self.json_values[node]
            return node

        return json.dumps(walk(json.loads(real)))

    def shapes(self, text):
        text = NPUB.sub(lambda m: self.npubs.get(m.group(), m.group()), text)
        text = HEX64.sub(lambda m: self.npub_hex.get(m.group().lower(), m.group()), text)
        return EMAIL.sub(lambda m: self.emails.get(m.group(), m.group()), text)

    def everywhere(self, text):
        """Replace npubs, emails and long real values in SQL or a test script.

        Whole words only: a real "aaaaaaaaaaaa" must not cut into a made-up
        64-character test key.
        """
        text = self.shapes(text)
        for real in sorted(self.values, key=len, reverse=True):
            if len(real) >= MIN_TEXT_LEN and real in text:
                fake = self.values[real]
                text = re.sub(r"(?<![A-Za-z0-9])" + re.escape(real) + r"(?![A-Za-z0-9])",
                              lambda _m, f=fake: f, text)
        return text


def _column_types(lines):
    types, table = {}, None
    for line in lines:
        m = CREATE_TABLE.match(line)
        if m:
            table = m.group(1)
            continue
        if table is None:
            continue
        if line.startswith(");"):
            table = None
            continue
        parts = line.strip().rstrip(",").split(" ", 1)
        if len(parts) == 2 and parts[0] != "CONSTRAINT":
            types[(table, parts[0])] = re.split(r" NOT NULL| DEFAULT ", parts[1])[0]
    return types


def _copy_blocks(lines):
    """Yield (header index, end index, table, columns) for each COPY block."""
    i = 0
    while i < len(lines):
        m = COPY_HEADER.match(lines[i])
        if m:
            end = lines.index("\\.", i + 1)
            yield i, end, m.group(1), [c.strip() for c in m.group(2).split(",")]
            i = end
        i += 1


def _kinds(table, columns, types):
    kinds, missing = [], []
    for column in columns:
        sql_type = types.get((table, column))
        listed = COLUMNS.get(table, {}).get(column)
        if listed is None and not (sql_type and NON_TEXT_TYPE.match(sql_type)):
            missing.append(f"{table}.{column}")
        kinds.append(listed or "keep")
    return kinds, missing


def _check_out(out, dump, postman):
    out = out.resolve()
    real_dirs = (dump.resolve().parent, postman.resolve())
    for target in (out, out / "db" / "dump.sql", out / "postman" / "collections"):
        for real in real_dirs:
            if target == real or real in target.parents:
                raise Refused(f"refusing to write {target}: it is inside the real files' folder {real}")


def read_allow(path):
    if path is None:
        return set()
    lines = Path(path).read_text().splitlines()
    return {s for s in (l.strip() for l in lines) if s and not s.startswith("#")}


def build(dump_path, postman_dir, allowed=()):
    """Return (made-up dump text, {collection name: made-up text})."""
    dump_text = dump_path.read_text(encoding="utf-8")
    collections = {p.name: p.read_text(encoding="utf-8")
                   for p in sorted((postman_dir / "collections").glob("*.json"))}
    sources = [dump_text, *collections.values()]
    if any(NSEC.search(s) for s in sources):
        raise Refused("an nsec is in the real input; a made-up copy must hold none")

    lines = dump_text.split("\n")
    types = _column_types(lines)
    blocks = [b for b in _copy_blocks(lines) if b[1] > b[0] + 1]
    missing = [m for _, _, table, cols in blocks for m in _kinds(table, cols, types)[1]]
    if missing:
        raise Refused("columns not classified in COLUMNS: " + ", ".join(missing))

    faker = Faker((npub for s in sources for npub in NPUB.findall(s)), allowed)
    for s in sources:
        for npub in NPUB.findall(s):
            faker.npub(npub)
        for email in EMAIL.findall(s):
            faker.email(email)

    rows = {}
    for start, end, table, cols in blocks:
        kinds, _ = _kinds(table, cols, types)
        for index in range(start + 1, end):
            fields = lines[index].split("\t")
            for i, kind in enumerate(kinds):
                field = fields[i]
                if field == "\\N":
                    continue
                if kind == "keep":
                    fields[i] = faker.shapes(field)
                elif kind == "json":
                    fields[i] = _copy(faker.json(cols[i], _uncopy(field)))
                else:
                    limit = _varchar_limit(types.get((table, cols[i])))
                    fields[i] = _copy(faker.value(kind, cols[i], _uncopy(field), limit))
            rows[index] = "\t".join(fields)

    out, plain = [], []
    in_copy = set()
    for start, end, *_ in blocks:
        in_copy.update(range(start + 1, end))
    for index, line in enumerate(lines):
        if index in in_copy:
            if plain:
                out.append(faker.everywhere("\n".join(plain)))
                plain = []
            out.append(rows[index])
        else:
            plain.append(line)
    if plain:
        out.append(faker.everywhere("\n".join(plain)))
    made_up_dump = HEADER + "\n".join(out)

    made_up_collections = {name: faker.everywhere(text) for name, text in collections.items()}
    return made_up_dump, made_up_collections


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--real-dump", required=True)
    parser.add_argument("--real-postman", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--allow", help="vetted made-up values to leave unchanged, one per line")
    args = parser.parse_args(argv)
    dump, postman, out = Path(args.real_dump), Path(args.real_postman), Path(args.out)

    try:
        _check_out(out, dump, postman)
        if not dump.is_file() or not (postman / "collections").is_dir():
            raise Refused(f"real dump or {postman}/collections not found")
        made_up_dump, made_up_collections = build(dump, postman, read_allow(args.allow))
    except (Refused, OSError, ValueError) as e:
        print(f"make-clean-fixture: {e}", file=sys.stderr)
        return 2

    (out / "db").mkdir(parents=True, exist_ok=True)
    (out / "db" / "dump.sql").write_text(made_up_dump, encoding="utf-8")
    target = out / "postman" / "collections"
    target.mkdir(parents=True, exist_ok=True)
    for stale in target.glob("*.json"):
        if stale.name not in made_up_collections:
            stale.unlink()
    for name, text in made_up_collections.items():
        (target / name).write_text(text, encoding="utf-8")
    print(f"make-clean-fixture: wrote {out}/db/dump.sql and {len(made_up_collections)} collection(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
