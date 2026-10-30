#!/usr/bin/env python3
"""Refuse a tree that holds real user data, before it can reach gitworkshop.

    check-no-real-data.py [--real-dump webrtc/db/dump.sql \
        --real-postman webrtc/postman] [--allow made-up-keys.txt] <tree>

Exit 0: nothing real found. Exit 1: findings, printed as path:line with the
value masked, so the output is safe to paste anywhere. Exit 2: the check
could not run (a real source or a personal column is missing); it fails
closed rather than pass a tree it could not check.

What counts as real is read from the real files on every run and never
written down, so the guard itself holds nothing worth leaking:
  - every npub, nsec, 64-hex value and email anywhere in the real dump or
    Postman files, plus the hex form of each real npub;
  - every value of PERSONAL_COLUMNS at least MIN_TEXT_LEN long.
Any nsec not in the --allow file is refused too, real or not, as is any
private key block or Google service-account key, and files whose path alone
means a backup, an env file, a TLS key or a MaxMind database (not ours to
publish). Without --real-dump and --real-postman only these run: the push
guard's mode, since the team repository's data was cleaned before the move.
"""

import argparse
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

# Columns that hold a person's data or a secret. A column that disappears
# from the dump stops the check (exit 2): a renamed column would otherwise
# drop out of the guard without anyone noticing.
PERSONAL_COLUMNS = {
    "users": (
        "npub", "lightning_contact", "onchain_address", "rejection_feedback",
        "profile_pic_url", "live_check_photo", "btcpay_url", "btcpay_store_id",
        "btcpay_api_key_enc", "nwc_connection_enc", "bolt12_offer",
    ),
    "account_badges": ("npub", "badge_image", "nostr_event_id"),
    "lawyer_badges": ("npub", "badge_image", "nostr_event_id"),
    "admin_persona_profiles": ("full_name", "department"),
    "user_invites": ("token_hash", "full_name", "department"),
    "affidavit_screening_submissions": (
        "affidavit_key", "id_card_key", "selfie_key", "full_name", "address",
        "lawyer_registry_website", "reviewer_notes",
        "generic_verification_source_url", "verified_registry_url",
    ),
    "screening_submissions": ("certificate_key", "reviewer_notes"),
    "approval": ("document1", "document2"),
    "audit_logs": ("actor_npub", "message", "details"),
    "calendar_events": ("reason", "title", "description"),
    "lawyer_time_slots": ("reason", "lightning_payment_hash", "payment_proof_key"),
    "chat_messages": ("content_ciphertext", "content_nonce"),
    "refresh_tokens": ("token_hash",),
    "rooms": ("room_id", "room_name"),
    "tickets": ("name", "description", "docs", "image"),
    "support_tickets": (
        "title", "body", "screenshot_key", "log_text", "diagnostic_context",
        "attached_logs", "github_issue_url", "github_last_error",
    ),
    "host_github_config": ("repo_url", "api_token_enc"),
    "host_branding": ("product_name", "icon_key", "logo_data_url"),
    "invoices": (
        "lawyer_wallet", "platform_wallet", "user_invoice", "user_payment_hash",
        "lawyer_invoice", "lawyer_payment_hash", "verify_url", "nip57_zapper_pubkey",
        "forward_error",
    ),
    "split_payment_sessions": (
        "attorney_invoice", "attorney_payment_hash", "attorney_wallet",
        "attorney_verify_url", "platform_invoice", "platform_payment_hash",
        "refund_url",
    ),
    "btcpay_onchain_payments": (
        "btcpay_invoice_id", "address", "txid", "forward_txid", "forward_error",
    ),
}

# Shorter values ("Busy", "PH", "test") also occur in ordinary code and copy,
# so matching them would refuse every tree.
MIN_TEXT_LEN = 8

BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
SHAPES = {
    "npub": re.compile(rb"npub1[02-9ac-hj-np-z]{58}"),
    "nsec": re.compile(rb"nsec1[02-9ac-hj-np-z]{58}"),
    "hex": re.compile(rb"(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])"),
    # The lookbehind is what keeps this linear: unanchored, every byte of a
    # base64 image starts a match attempt that runs to the end of the image.
    "email": re.compile(rb"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
}
# Refused wherever they appear and whatever --allow says: a key is never made
# up for a test, and its header alone would let an allow entry pass them all.
KEYS = {
    "private key": re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"),
    "service account key": re.compile(rb'"type"\s*:\s*"service_account"'),
}
MASKED_KINDS = {"npub", "nsec", "hex", "npub (hex form)"}
COPY_HEADER = re.compile(r"^COPY public\.(\w+) \((.*)\) FROM stdin;$")
COPY_ESCAPE = re.compile(r"\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)")
COPY_CHARS = {"b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}


class SourceError(Exception):
    pass


@dataclass
class Finding:
    path: str
    line: int | None
    kind: str
    shown: str


@dataclass
class RealValues:
    shapes: dict  # normalised shape value -> kind
    texts: dict  # exact bytes -> column name


def _uncopy(field):
    def one(m):
        esc = m.group(1)
        if esc[0] == "x":
            return chr(int(esc[1:], 16))
        if esc[0].isdigit():
            return chr(int(esc, 8))
        return COPY_CHARS.get(esc, esc)

    return COPY_ESCAPE.sub(one, field)


def _npub_to_hex(npub):
    acc = bits = 0
    out = bytearray()
    for ch in npub[5:-6]:
        acc = (acc << 5) | BECH32.index(ch)
        bits += 5
        if bits >= 8:
            bits -= 8
            out.append((acc >> bits) & 0xFF)
    return out.hex().encode()


def _normalise(kind, value):
    return value if kind in ("npub", "nsec") else value.lower()


def _is_one_shape(value):
    return any(p.fullmatch(value) for p in SHAPES.values())


def _add_shapes(shapes, data):
    for kind, pattern in SHAPES.items():
        for m in pattern.finditer(data):
            value = _normalise(kind, m.group())
            shapes.setdefault(value, kind)
            if kind == "npub":
                shapes.setdefault(_npub_to_hex(value.decode()), "npub (hex form)")


def load_real_values(dump_path, postman_dir):
    dump_path, postman_dir = Path(dump_path), Path(postman_dir)
    if not dump_path.is_file():
        raise SourceError(f"real dump not found: {dump_path}")
    if not postman_dir.is_dir():
        raise SourceError(f"real Postman folder not found: {postman_dir}")

    raw = dump_path.read_bytes()
    shapes = {}
    _add_shapes(shapes, raw)
    for path in sorted(postman_dir.rglob("*")):
        if path.is_file():
            _add_shapes(shapes, path.read_bytes())

    texts = {}
    seen_columns = set()
    wanted = None
    for line in raw.decode("utf-8", "replace").splitlines():
        if wanted is None:
            m = COPY_HEADER.match(line)
            if m and m.group(1) in PERSONAL_COLUMNS:
                table = m.group(1)
                cols = [c.strip() for c in m.group(2).split(",")]
                wanted = {i: f"{table}.{c}" for i, c in enumerate(cols)
                          if c in PERSONAL_COLUMNS[table]}
                seen_columns.update(wanted.values())
            continue
        if line == "\\.":
            wanted = None
            continue
        fields = line.split("\t")
        for i, column in wanted.items():
            if i >= len(fields) or fields[i] == "\\N":
                continue
            for form in {fields[i], _uncopy(fields[i])}:
                value = form.encode()
                if len(form) >= MIN_TEXT_LEN and not _is_one_shape(value):
                    texts.setdefault(value, column)

    missing = sorted(f"{t}.{c}" for t, cols in PERSONAL_COLUMNS.items()
                     for c in cols if f"{t}.{c}" not in seen_columns)
    if missing:
        raise SourceError("personal columns missing from the real dump "
                          "(update PERSONAL_COLUMNS): " + ", ".join(missing))
    return RealValues(shapes, texts)


def _prefix_pattern(prefixes):
    """One regex for many fixed-length prefixes, shaped as a trie.

    A flat alternation of ~1,500 literals is tried branch by branch at every
    byte of a 40 MB dump; the trie rejects most positions on the first byte.
    """
    trie = {}
    for p in prefixes:
        node = trie
        for b in p:
            node = node.setdefault(b, {})

    def emit(node):
        if not node:
            return b""
        parts = [re.escape(bytes([b])) + emit(child) for b, child in sorted(node.items())]
        return parts[0] if len(parts) == 1 else b"(?:" + b"|".join(parts) + b")"

    return re.compile(b"(?=(" + emit(trie) + b"))")


def _risky_path(rel):
    name = rel.name
    return (
        "db_backups" in rel.parts
        # .mmdb: MaxMind's GeoLite2 licence forbids disclosing the database (§6.1).
        or name.endswith((".dump", ".pem", ".key", ".p12", ".pfx", ".mmdb"))
        or name == ".env"
        or (name.startswith(".env.") and not name.endswith(".example"))
    )


def _mask(kind, value):
    if kind in MASKED_KINDS:
        text = value.decode("ascii", "replace")
        return f"{text[:8]}…{text[-4:]}"
    return f"({len(value)} bytes)"


def scan(tree, real_values, allowed):
    tree = Path(tree)
    allowed = {a.encode() if isinstance(a, str) else a for a in allowed}
    allowed |= {a.lower() for a in allowed}
    texts = {v: k for v, k in real_values.texts.items() if v not in allowed}
    by_prefix = {}
    for value in texts:
        by_prefix.setdefault(value[:MIN_TEXT_LEN], []).append(value)
    text_pattern = _prefix_pattern(by_prefix) if by_prefix else None

    findings = []
    for dirpath, dirnames, filenames in os.walk(tree):
        dirnames[:] = sorted(d for d in dirnames if d != ".git")
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            rel = path.relative_to(tree)
            if _risky_path(rel):
                findings.append(Finding(rel.as_posix(), None, "risky path", "file not allowed"))
                continue
            if path.is_symlink() or not path.is_file():
                continue
            data = path.read_bytes()
            hits = []
            for kind, pattern in KEYS.items():
                hits.extend((m.start(), kind, m.group()) for m in pattern.finditer(data))
            for kind, pattern in SHAPES.items():
                for m in pattern.finditer(data):
                    value = m.group()
                    if value in allowed or value.lower() in allowed:
                        continue
                    if kind == "nsec":
                        hits.append((m.start(), "nsec", value))
                    elif _normalise(kind, value) in real_values.shapes:
                        hits.append((m.start(), real_values.shapes[_normalise(kind, value)], value))
            if text_pattern:
                for m in text_pattern.finditer(data):
                    for value in by_prefix[m.group(1)]:
                        if data.startswith(value, m.start()):
                            hits.append((m.start(), texts[value], value))
            reported = set()
            line, counted_to = 1, 0
            for start, kind, value in sorted(hits):
                line += data.count(b"\n", counted_to, start)
                counted_to = start
                if (line, kind) not in reported:
                    reported.add((line, kind))
                    findings.append(Finding(rel.as_posix(), line, kind, _mask(kind, value)))
    return findings


def _read_allow(path):
    if path is None:
        return set()
    lines = Path(path).read_text().splitlines()
    return {s for s in (l.strip() for l in lines) if s and not s.startswith("#")}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--real-dump")
    parser.add_argument("--real-postman")
    parser.add_argument("--allow", help="made-up keys and vetted public values, one per line")
    parser.add_argument("tree")
    args = parser.parse_args(argv)

    try:
        if not Path(args.tree).is_dir():
            raise SourceError(f"tree to check not found: {args.tree}")
        if args.real_dump is None and args.real_postman is None:
            real = RealValues({}, {})
        elif args.real_dump is None or args.real_postman is None:
            raise SourceError("--real-dump and --real-postman go together")
        else:
            real = load_real_values(args.real_dump, args.real_postman)
        allowed = _read_allow(args.allow)
    except (SourceError, OSError) as e:
        print(f"check-no-real-data: cannot check: {e}", file=sys.stderr)
        return 2

    findings = scan(args.tree, real, allowed)
    for f in findings:
        where = f.path if f.line is None else f"{f.path}:{f.line}"
        print(f"{where}: {f.kind}: {f.shown}")
    if findings:
        print(f"check-no-real-data: {len(findings)} real value(s) or risky file(s) found",
              file=sys.stderr)
        return 1
    print("check-no-real-data: nothing real found")
    return 0


if __name__ == "__main__":
    sys.exit(main())
