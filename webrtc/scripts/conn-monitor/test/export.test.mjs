// Checks the call monitor's exported files: only the shown lines, never a person's name.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine } from '../parse.mjs';
import { createState, apply, snapshot } from '../state.mjs';
import { exportText, exportJson, fileName } from '../export.mjs';
import * as F from './fixtures.mjs';

function buildCall() {
  const s = createState();
  for (const l of [F.REGISTER_A, F.REGISTER_B, F.CONN_B_CONNECTING, F.CONN_B_CONNECTED, F.CONN_A_CONNECTED, F.AUDIO_A, F.LEAVE_B]) {
    apply(s, parseLine(l));
  }
  return snapshot(s).calls[0];
}

function lines() {
  return buildCall().lines;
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
  const call = buildCall();
  const out = exportJson('22', 'all', '9c1e77ab|b0aa1111', call.lines, call);
  assert.ok(!out.includes('Juan'));
  assert.ok(!out.includes('Maria'));
  const j = JSON.parse(out);
  assert.equal(j.room, '22');
  assert.equal(j.filter, 'all');
  assert.equal(j.scope, '9c1e77ab|b0aa1111');
  assert.equal(j.lines.length, 3);
  assert.deepEqual(Object.keys(j.lines[0]).sort(), ['at', 'fields', 'level', 'text']);
  assert.equal(j.lines[0].level, 'WARN');
  assert.equal(j.lines[0].fields.state, 'connecting');
  assert.equal(j.summary.totalLines, 3);
  assert.equal(j.summary.warnLines, 1);
  assert.equal(j.summary.collapsedPeriodic, 0);
  assert.equal(j.summary.participants.length, 2);
  assert.equal(j.summary.links.find((l) => l.from === 'b0aa1111').peakRttMs, 40);
  assert.ok(j.summary.activity.some((a) => a.kind === 'left' && a.peer === '9c1e77ab'));
});

test('json_collapses_unchanged_consecutive_periodic_heartbeats', () => {
  const p1 = F.CONN_B_CONNECTED.replace('trigger=change', 'trigger=periodic');
  const p2 = p1.replace('03:07:20', '03:12:20').replace('t=0m19s', 't=5m19s');
  const p3 = p1.replace('03:07:20', '03:17:20').replace('t=0m19s', 't=10m19s');
  const s = createState();
  for (const l of [F.CONN_B_CONNECTED, p1, p2, p3]) apply(s, parseLine(l));
  const j = JSON.parse(exportJson('22', 'all', null, snapshot(s).calls[0].lines));
  assert.equal(j.summary.totalLines, 4);
  assert.equal(j.summary.collapsedPeriodic, 2);
  assert.equal(j.lines.length, 2);
  assert.equal(j.lines[1].repeatCount, 3);
  assert.equal(j.lines[1].lastAt, '2026-11-25T03:17:20.000000Z');
});

test('file_name_reflects_scope_and_filter', () => {
  assert.equal(fileName('22', null, 'all', 'txt'), 'conn-room22.txt');
  assert.equal(fileName('22', '9c1e77ab|b0aa1111', 'warn', 'json'), 'conn-room22-9c1e77ab-b0aa1111-warnings.json');
  assert.equal(fileName('22', '9c1e77ab', 'all', 'txt'), 'conn-room22-9c1e77ab.txt');
  assert.equal(fileName('2/2', '../x', 'all', 'txt'), 'conn-room22-x.txt');
});
