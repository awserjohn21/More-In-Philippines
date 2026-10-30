#!/usr/bin/env python3
"""Compare db-design.md tables (name/column/nullability) with information_schema.
usage: webrtc/docs/database/check-schema-vs-design.py <psql-conn-args...>   e.g. -h 127.0.0.1 -p 55490 -U test_user -d testdb"""
import re, subprocess, sys, os
doc = open(os.path.join(os.path.dirname(__file__), 'db-design.md')).read()
tables = {}; cur = None
for line in doc.splitlines():
    m = re.match(r'^## \*\*`(\w+)`\*\*(?: / \*\*`(\w+)`\*\*)?', line)
    if m:
        cur = None
        for n in m.groups():
            if n: tables[n] = {}
        names = [n for n in m.groups() if n]
        cur = names; continue
    if line.startswith('#') and not line.startswith('##'): cur = None
    if cur and line.startswith('|') and not line.startswith(('| Column', '| Table', '|---')):
        c = [x.strip() for x in line.strip().strip('|').split('|')]
        targets = cur
        # Combined sections list two tables in one grid; the first cell names the table and is
        # blank on its continuation rows.
        if len(cur) > 1:
            if c[0]: owner = c[0]
            c, targets = c[1:], [owner]
        if len(c) >= 3 and re.match(r'^\w+$', c[0]):
            for n in targets: tables[n][c[0]] = (c[1], 'NOT NULL' in c[2])
q = """select table_name, column_name, is_nullable='NO', data_type from information_schema.columns where table_schema='public'"""
out = subprocess.check_output(['psql', *sys.argv[1:], '-At', '-F', '|', '-c', q], env={**os.environ}).decode()
live = {}
for l in out.splitlines():
    t, c, nn, ty = l.split('|'); live.setdefault(t, {})[c] = (nn == 't', ty)
dsg = set(tables); lv = set(live)
print('tables in design, missing live :', sorted(dsg - lv))
print('tables live, not in design     :', sorted(lv - dsg))
for t in sorted(dsg & lv):
    d, l = tables[t], live[t]
    miss = sorted(set(d) - set(l)); extra = sorted(set(l) - set(d))
    nn = sorted(c for c in set(d) & set(l) if d[c][1] != l[c][0])
    if miss or extra or nn:
        print(f'[{t}]')
        if miss: print('   missing live columns :', miss)
        if extra: print('   extra live columns   :', extra)
        if nn: print('   nullability differs  :', [(c, 'design NOT NULL' if d[c][1] else 'design NULL') for c in nn])
