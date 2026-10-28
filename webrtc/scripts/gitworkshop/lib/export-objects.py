#!/usr/bin/env python3
"""Write out what a set of commits adds, so check-no-real-data.py can scan it.

    export-objects.py --out DIR -- <git rev-list arguments>

Run inside the repository. For the commits the arguments select, writes
every file whose content is among the objects they add, at
DIR/files/<blob id>/<path> (a blob only a tag reaches included), and every commit and annotated-tag message at
DIR/messages/<id>.txt. Identities are left out: authors are npubs by
design, and the push guard's identity rule is a separate decision (GD.11).

A file keeps its path, so the guard's path rules (backups, env files) still
apply. Blobs come from one `git cat-file --batch`, so a large push costs one
process, not one per file.
"""

import argparse
import subprocess
import sys
import threading
from pathlib import Path


def git(*args, data=None):
    return subprocess.run(["git", *args], input=data, capture_output=True, check=True).stdout


def safe_path(path):
    # Trees from a push are not trusted to be well formed: a ".." would write
    # outside DIR, and a ".git" part would be skipped by the guard.
    parts = ["_git" if p == ".git" else p for p in path.split("/")]
    if any(p in ("", ".", "..") for p in parts):
        return None
    return "/".join(parts)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", required=True)
    parser.add_argument("revs", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    revs = args.revs[1:] if args.revs[:1] == ["--"] else args.revs
    out = Path(args.out)
    (out / "files").mkdir(parents=True, exist_ok=True)
    (out / "messages").mkdir(parents=True, exist_ok=True)

    commits = git("rev-list", *revs).decode().split()
    listed = git("rev-list", "--objects", *revs).decode("utf-8", "surrogateescape").splitlines()
    names = dict((line.split(" ", 1) + [""])[:2] for line in listed if line)
    ids = "\n".join(names) + "\n"
    blobs, tags = set(), []
    for line in git("cat-file", "--batch-check=%(objecttype) %(objectname)", data=ids.encode()).decode().splitlines():
        kind, oid = line.split(" ", 1)
        if kind == "blob":
            blobs.add(oid)
        elif kind == "tag":
            tags.append(oid)

    # A blob that rev-list lists once may sit at several paths, and each path
    # matters to the guard's path rules, hence every commit's full tree.
    wanted = set()
    for commit in commits:
        for entry in git("ls-tree", "-r", "-z", commit).split(b"\0"):
            if not entry:
                continue
            meta, path = entry.split(b"\t", 1)
            _, kind, oid = meta.decode().split(" ")
            if kind == "blob" and oid in blobs:
                wanted.add((oid, path.decode("utf-8", "surrogateescape")))
    # A tag can name a blob or tree that no commit holds; rev-list still knows
    # its path (relative to the tagged tree), or none for a tagged blob.
    covered = {oid for oid, _ in wanted}
    wanted.update((oid, names[oid] or "tagged-object") for oid in blobs - covered)

    unsafe = 0
    order = sorted(wanted)
    objects = [oid for oid, _ in order] + commits + tags
    batch = subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    # Fed from a thread: written all at once, a large push fills both pipes
    # and cat-file and this script wait on each other for good.
    def feed():
        batch.stdin.write(("\n".join(objects) + "\n").encode())
        batch.stdin.close()
    writer = threading.Thread(target=feed)
    writer.start()
    for i, oid in enumerate(objects):
        size = int(batch.stdout.readline().split()[2])
        data = batch.stdout.read(size)
        batch.stdout.read(1)
        if i < len(order):
            rel = safe_path(order[i][1])
            if rel is None:
                unsafe += 1
                rel = f"unsafe-path-{unsafe}"
            target = out / "files" / oid[:12] / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        else:
            _, _, message = data.partition(b"\n\n")
            (out / "messages" / f"{oid}.txt").write_bytes(message)
    writer.join()
    batch.wait()
    print(f"export-objects: {len(order)} file(s), {len(commits)} commit(s), {len(tags)} tag(s)",
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
