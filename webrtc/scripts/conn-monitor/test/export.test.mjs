// Checks the call monitor's exported files: only the shown lines, never a person's name.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from '../parse.mjs';
import { createState, apply, snapshot } from '../state.mjs';
import { exportText, exportJson, fileName } from '../export.mjs';
import * as F from './fixtures.mjs';

function lines() {
  const s = createState();
  for (const l of [F.REGISTER_A, F.REGISTER_B, F.CONN_B_CONNECTING, F.CONN_B_CONNECTED, F.CONN_A_CONNECTED]) apply(s, parseLine(l));
  return snapshot(s).calls[0].lines;
}

test('text_has_only_shown_lines_with_level', () => {
  const shown = lines().filter((l) => l.warn);
  const out = exportText(shown);
  const rows = out.trimEnd().split('\n');
  assert.equal(rows.length, 1);
  assert.match(rows[0], /^2026-11-25T03:07:10\.000000Z WARN \[conn\] t=0m09s /);
  assert.ok(out.endsWith('\n'));
});

test('text_marks_unknown_time', () => {
  assert.match(exportText([{ at: null, warn: false, text: '[conn] t=0m01s room=1' }]), /^- INFO \[conn\]/);
});

test('json_has_no_names', () => {
  const out = exportJson('22', 'all', '9c1e77ab|22-17-b0', lines());
  assert.ok(!out.includes('Juan'));
  assert.ok(!out.includes('Maria'));
  const j = JSON.parse(out);
  assert.equal(j.room, '22');
  assert.equal(j.filter, 'all');
  assert.equal(j.scope, '9c1e77ab|22-17-b0');
  assert.equal(j.lines.length, 3);
  assert.deepEqual(Object.keys(j.lines[0]).sort(), ['at', 'level', 'text']);
  assert.equal(j.lines[0].level, 'WARN');
});

test('file_name_reflects_scope_and_filter', () => {
  assert.equal(fileName('22', null, 'all', 'txt'), 'conn-room22.txt');
  assert.equal(fileName('22', '9c1e77ab|22-17-b0', 'warn', 'json'), 'conn-room22-9c1e77ab-22-17-b0-warnings.json');
  assert.equal(fileName('22', '9c1e77ab', 'all', 'txt'), 'conn-room22-9c1e77ab.txt');
  assert.equal(fileName('2/2', '../x', 'all', 'txt'), 'conn-room22-x.txt');
});
