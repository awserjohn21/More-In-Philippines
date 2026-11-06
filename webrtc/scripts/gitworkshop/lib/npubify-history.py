#!/usr/bin/env python3
#
# Rewrites the old GitHub history so every author and committer is an npub,
# for import-history.sh (GD.2 reversed 2026-11-06: the history is published,
# but no name or email is, GD.11). Run inside the repository that holds the
# commits; it writes the rewritten commits there and prints the new tip.
# Trees, messages and dates are kept byte for byte, so blame and log show the
# same changes under npubs. A signature is dropped: it covered the old bytes.
#
# Who is which npub comes from a file of "<email> <npub>" lines, matched
# without regard to case, and a "# note" may follow. Every email in the history must be listed, the
# non-people too (GitHub's web-flow committer, bots): one unlisted email would
# publish a name, so the run lists all of them and writes nothing. An identity
# that is already an npub ("<npub> <npub>" or "<npub> <npub@nostr>") passes
# through and is normalised to "<npub> <npub>". A commit and its signed twin
# (GitHub's web-flow signed copies, 169 in this history) differ only in the
# dropped signature, so they become one commit, and a merge of two twins
# keeps one parent.
#
# Usage: npubify-history.py <authors-file> <rev>

import os
import re
import subprocess
import sys

IDENTITY = re.compile(rb"^(author|committer) (.*) <([^<>]*)> (\d+ [+-]\d{4})$")
SIGNATURE = (b"gpgsig", b"gpgsig-sha256")
NPUB = re.compile(r"npub1[02-9ac-hj-np-z]{58}")


def git(*args, stdin=None):
    return subprocess.run(["git", *args], input=stdin, check=True, stdout=subprocess.PIPE).stdout


def load_map(path):
    if not os.path.exists(path):
        sys.exit(f"npubify-history: no authors file at {path}; copy gitworkshop-history-authors.example.txt")
    people = {}
    for n, line in enumerate(open(path, encoding="utf-8"), 1):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) != 2:
            sys.exit(f"npubify-history: {path}:{n}: expected '<email> <npub>', got {line!r}")
        email, npub = parts
        if npub == "NEEDS_NPUB":
            continue
        if not NPUB.fullmatch(npub):
            sys.exit(f"npubify-history: {path}:{n}: {npub!r} is not an npub")
        if people.setdefault(email.lower().encode(), npub.encode()) != npub.encode():
            sys.exit(f"npubify-history: {path}:{n}: {email} is listed with two npubs")
    if not people:
        sys.exit(f"npubify-history: {path} lists nobody")
    return people


# A signature runs over several lines, each extra one starting with a space.
def fields(head):
    out = []
    for line in head.split(b"\n"):
        if line.startswith(b" ") and out:
            out[-1].append(line)
        else:
            out.append([line])
    return out


def npub_of(email, people):
    email = email.lower().removesuffix(b"@nostr")
    if NPUB.fullmatch(email.decode(errors="replace")):
        return email
    return people.get(email)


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


def main(argv):
    if len(argv) != 2:
        sys.exit("usage: npubify-history.py <authors-file> <rev>")
    people = load_map(argv[0])
    tip = git("rev-parse", "--verify", argv[1] + "^{commit}").strip()
    # --topo-order, parents first, so a parent is always rewritten before its child.
    order = git("rev-list", "--reverse", "--topo-order", tip).split()
    read = Reader()

    raws = {oid: read(oid) for oid in order}
    unmapped = {}
    for raw in raws.values():
        for field in fields(raw.partition(b"\n\n")[0]):
            m = IDENTITY.match(field[0])
            if m and npub_of(m.group(3), people) is None:
                key = m.group(3).lower()
                unmapped.setdefault(key, set()).add(m.group(2))
    if unmapped:
        for email in sorted(unmapped):
            names = ", ".join(sorted(n.decode(errors="replace") for n in unmapped[email]))
            print(f"npubify-history: no npub for {email.decode(errors='replace')} ({names})", file=sys.stderr)
        sys.exit(f"npubify-history: {len(unmapped)} email(s) unlisted, so nothing was rewritten")

    renamed = {}
    for oid in order:
        head, sep, body = raws[oid].partition(b"\n\n")
        out, parents = [], set()
        for field in fields(head):
            line = field[0]
            if line.startswith(b"parent "):
                parent = renamed[line[7:]]
                # Two parents that were twins before are one commit now.
                if parent in parents:
                    continue
                parents.add(parent)
                field[0] = b"parent " + parent
            elif line.split(b" ", 1)[0] in SIGNATURE:
                continue
            else:
                m = IDENTITY.match(line)
                if m:
                    npub = npub_of(m.group(3), people)
                    field[0] = b"%s %s <%s> %s" % (m.group(1), npub, npub, m.group(4))
            out.append(field)
        new = b"\n".join(b"\n".join(f) for f in out) + sep + body
        renamed[oid] = git("hash-object", "-t", "commit", "-w", "--stdin", stdin=new).strip()
    read.close()

    twins = len(order) - len(set(renamed.values()))
    print(f"{len(order)} commits rewritten, {len(people)} emails listed", file=sys.stderr)
    if twins:
        print(f"{twins} commits were copies of another that differed only in a signature or an identity, now the same commit", file=sys.stderr)
    print(renamed[tip].decode())


if __name__ == "__main__":
    main(sys.argv[1:])
