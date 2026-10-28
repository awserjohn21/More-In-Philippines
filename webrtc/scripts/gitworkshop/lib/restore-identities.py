#!/usr/bin/env python3
#
# Builds the copy of gitworkshop's history that the GitHub mirror gets. A
# commit GitHub already has stays GitHub's own, with its id; each commit new
# on gitworkshop gets every listed npub turned into the person's GitHub
# username and no-reply email, with tree, message and dates kept byte for
# byte. Ported from MoreInLaw - Offline's restore-identities.py for this
# repository's one-commit history (GD.2, GD.5).
#
# "GitHub already has it" is matched by content (tree, message, dates,
# parents, other headers), never by name or id. So the authors file may grow
# after commits were mirrored, or differ a little between maintainers, and the
# copy still fast-forwards: what went keeps its names, only new commits use
# today's file. Matching by id alone would rename those commits again, give
# them new ids, and block the mirror for good. The single migration commit is
# matched like any other, so it stays the team's even if its npub is listed.
#
# An npub is restored only when the authors file gives it one username and
# one no-reply email. The team npub (several people) and an npub with no
# no-reply line stay npubs on GitHub, and are listed on stderr. So does an
# npub the file does not list at all (the user, 2026-10-23, option C): mostly
# app users whose suggestions were merged, who must not block the copy, but
# now and then a developer someone forgot to add.
#
# The authors file (webrtc/gitworkshop-authors.txt, or $GITWORKSHOP_AUTHORS)
# uses MoreInLaw - Offline's format, one "<email> <username> <npub>" per line,
# so one list serves both repositories.
#
# Usage: restore-identities.py <github-rev>... -- <rev>...
# Prints the restored tip of each <rev>, one per line, in order.

import hashlib
import os
import re
import subprocess
import sys
from collections import defaultdict

IDENTITY = re.compile(rb"^(author|committer) (.*) <([^<>]*)> (\d+ [+-]\d{4})$")
SIGNATURE = (b"gpgsig", b"gpgsig-sha256")
NPUB = re.compile(r"npub1[02-9ac-hj-np-z]{58}")
NO_REPLY = "@users.noreply.github.com"
AUTHORS = os.environ.get("GITWORKSHOP_AUTHORS") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "gitworkshop-authors.txt"
)


def git(*args, stdin=None):
    return subprocess.run(["git", *args], input=stdin, check=True, stdout=subprocess.PIPE).stdout


def load_lines():
    """(email, username, npub) for each entry. Exits on any line it cannot
    read, because a mistake here renames commits on GitHub for good."""
    if not os.path.exists(AUTHORS):
        sys.exit(f"restore-identities: no authors file at {AUTHORS}; copy gitworkshop-authors.example.txt")
    entries, by_email = [], {}
    for n, line in enumerate(open(AUTHORS, encoding="utf-8"), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) != 3:
            sys.exit(f"restore-identities: {AUTHORS}:{n}: expected '<email> <username> <npub>', got {line!r}")
        email, username, npub = parts
        if not NPUB.fullmatch(npub):
            sys.exit(f"restore-identities: {AUTHORS}:{n}: {npub!r} is not an npub")
        if by_email.setdefault(email.lower(), npub) != npub:
            sys.exit(f"restore-identities: {AUTHORS}:{n}: {email} is listed with two npubs")
        entries.append((email, username, npub))
    if not entries:
        sys.exit(f"restore-identities: {AUTHORS} lists nobody")
    return entries


def fingerprint(entries):
    """Comments and line order do not change a copy, so they do not change this."""
    body = "".join(sorted(f"{e.lower()} {u} {n}\n" for e, u, n in entries))
    return hashlib.sha256(body.encode()).hexdigest()[:12]


def github_identities(entries):
    """npub -> (username, no-reply email), for each npub the file gives exactly one of."""
    usernames, no_reply = defaultdict(set), defaultdict(set)
    for email, username, npub in entries:
        usernames[npub].add(username)
        if email.lower().endswith(NO_REPLY):
            no_reply[npub].add((username, email))
    return {
        npub.encode(): (who[0].encode(), who[1].encode())
        for npub in usernames
        if len(usernames[npub]) == 1 and len(no_reply[npub]) == 1
        for who in no_reply[npub]
    }


# A signature runs over several lines, each extra one starting with a space.
def fields(head):
    out = []
    for line in head.split(b"\n"):
        if line.startswith(b" ") and out:
            out[-1].append(line)
        else:
            out.append([line])
    return out


class Reader:
    """One `git cat-file --batch` for every commit, not one git per commit."""

    def __init__(self):
        self.cat = subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def __call__(self, oid):
        self.cat.stdin.write(oid + b"\n")
        self.cat.stdin.flush()
        size = int(self.cat.stdout.readline().split()[2])
        raw = self.cat.stdout.read(size)
        self.cat.stdout.read(1)
        return raw

    def close(self):
        self.cat.stdin.close()
        self.cat.wait()


def history(tips):
    return git("rev-list", "--reverse", "--topo-order", *tips).split() if tips else []


def content_keys(tips, read):
    """Commit id -> a hash of everything restoring keeps: the commit without
    its names, emails and signature, and with its parents' keys for ids."""
    keys = {}
    for oid in history(tips):
        head, _, body = read(oid).partition(b"\n\n")
        h = hashlib.sha256()
        for field in fields(head):
            line = field[0]
            m = IDENTITY.match(line)
            if line.startswith(b"parent "):
                h.update(b"parent " + keys[line[7:]])
            elif m:
                h.update(m.group(1) + b" " + m.group(4))
            elif line.split(b" ", 1)[0] in SIGNATURE:
                continue
            else:
                h.update(b"\n".join(field))
            h.update(b"\n")
        h.update(b"\n" + body)
        keys[oid] = h.hexdigest().encode()
    return keys


def restore(raw, people, listed, renamed, kept, unlisted):
    head, sep, body = raw.partition(b"\n\n")
    changed = False
    out = []
    for field in fields(head):
        line = field[0]
        if line.startswith(b"parent "):
            parent = line[7:]
            if renamed.get(parent, parent) != parent:
                field[0] = b"parent " + renamed[parent]
                changed = True
        else:
            m = IDENTITY.match(line)
            # `ngit pr merge` signs as "<npub> <npub@nostr>".
            email = m.group(3).lower().removesuffix(b"@nostr") if m else None
            if email in people:
                name, address = people[email]
                field[0] = b"%s %s <%s> %s" % (m.group(1), name, address, m.group(4))
                changed = True
            elif email in listed:
                kept.add(email)
            elif email is not None and NPUB.fullmatch(email.decode(errors="replace")):
                unlisted.add(email)
        out.append(field)
    if not changed:
        return raw
    # A signature over the old bytes would not verify over the new ones.
    out = [f for f in out if f[0].split(b" ", 1)[0] not in SIGNATURE]
    return b"\n".join(b"\n".join(f) for f in out) + sep + body


def main(argv):
    if "--" not in argv:
        sys.exit("usage: restore-identities.py <github-rev>... -- <rev>...")
    split = argv.index("--")
    entries = load_lines()
    people = github_identities(entries)
    listed = {npub.encode() for _e, _u, npub in entries}
    print(f"authors file: {len(listed)} people, fingerprint {fingerprint(entries)}", file=sys.stderr)

    tip = lambda rev: git("rev-parse", "--verify", rev + "^{commit}").strip()
    github_tips, tips = [tip(r) for r in argv[:split]], [tip(r) for r in argv[split + 1 :]]
    read = Reader()
    on_github = {}
    for oid, key in content_keys(github_tips, read).items():
        on_github.setdefault(key, oid)
    source_keys = content_keys(tips, read)

    renamed, kept, unlisted = {}, set(), set()
    for oid in history(tips):
        if source_keys[oid] in on_github:
            renamed[oid] = on_github[source_keys[oid]]
            continue
        raw = read(oid)
        new = restore(raw, people, listed, renamed, kept, unlisted)
        renamed[oid] = oid if new == raw else git("hash-object", "-t", "commit", "-w", "--stdin", stdin=new).strip()
    read.close()

    new_here = sum(source_keys[oid] not in on_github for oid in renamed)
    print(f"{len(renamed) - new_here} commits already on GitHub, {new_here} new from gitworkshop", file=sys.stderr)
    for npub in sorted(kept):
        print(f"stays an npub on GitHub, as the authors file gives it no single GitHub identity: {npub.decode()}", file=sys.stderr)
    for npub in sorted(unlisted):
        print(f"stays an npub on GitHub, not in the authors file (a developer? add them): {npub.decode()}", file=sys.stderr)
    for t in tips:
        print(renamed[t].decode())


if __name__ == "__main__":
    main(sys.argv[1:])
