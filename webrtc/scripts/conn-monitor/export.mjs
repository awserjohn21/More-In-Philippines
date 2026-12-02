// Saves the Diagnostics lines on screen as a text or JSON file to attach to a ticket.
// It fails as an empty file, lines the filter should have hidden, or a name in the file.
// This runs when the user picks Export, then Text file or JSON file. Shared with the page.

/** One row per line: time (or `-`), level, then the server's line unchanged. */
export function exportText(lines) {
  return lines.map((l) => `${l.at ?? '-'} ${l.warn ? 'WARN' : 'INFO'} ${l.text}`).join('\n') + '\n';
}

/** Only the raw lines and short peer ids go in: names stay on the screen that showed them. */
export function exportJson(room, filter, scope, lines) {
  return JSON.stringify({
    room,
    exportedAt: new Date().toISOString(),
    filter,
    scope: scope ?? null,
    lines: lines.map((l) => ({ at: l.at ?? null, level: l.warn ? 'WARN' : 'INFO', text: l.text })),
  }, null, 2);
}

const safe = (s) => String(s).replace(/[^A-Za-z0-9-]/g, '');

export function fileName(room, scope, level, ext) {
  const who = scope ? '-' + scope.split('|').map(safe).filter(Boolean).join('-') : '';
  return `conn-room${safe(room)}${who}${level === 'warn' ? '-warnings' : ''}.${ext}`;
}
