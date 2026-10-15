import * as fs from 'fs';
import * as path from 'path';

import { TAB_ELIGIBILITY, TabKey } from '../../components/SuperAdmin/tabCatalog';

/**
 * Parses the Rust `TAB_ELIGIBILITY` ceiling out of
 * `src-rust/src/components/structs/tab_permissions.rs` and asserts it matches the frontend
 * copy in `tabCatalog.tsx` exactly. The two are hand-maintained in separate languages with no
 * shared source of truth (see the doc comments on both), so this is the only thing standing
 * between them silently drifting -- which would mean the editor offers a cell the backend
 * guard rejects, or hides one it would actually allow.
 */
function loadRustEligibility(): Record<string, string[]> {
  const rustPath = path.join(
    __dirname,
    '../../../src-rust/src/components/structs/tab_permissions.rs'
  );
  const source = fs.readFileSync(rustPath, 'utf-8');

  // 1. Map each `TAB_*` constant name to its string value, e.g. TAB_LAWYERS -> "lawyers".
  const constNameToValue: Record<string, string> = {};
  const constPattern = /pub const (TAB_[A-Z_]+): &str = "([a-z_]+)";/g;
  let constMatch: RegExpExecArray | null;
  while ((constMatch = constPattern.exec(source))) {
    constNameToValue[constMatch[1]] = constMatch[2];
  }
  expect(Object.keys(constNameToValue).length).toBeGreaterThan(0);

  // 2. Pull out the TAB_ELIGIBILITY array body.
  const arrayMatch = source.match(/pub const TAB_ELIGIBILITY:[^=]*=\s*&\[([\s\S]*?)\n\];/);
  expect(arrayMatch).not.toBeNull();
  const arrayBody = arrayMatch![1];

  // 3. Each entry looks like: (TAB_LAWYERS, &["super_admin", "tech_admin", "paralegal"]),
  //    rustfmt wraps entries that exceed the line width across several lines, so allow
  //    whitespace after the opening paren and a trailing comma before the closing one —
  //    without this the parser silently skips the wrapped entries and the assertion below
  //    compares a short list against the full frontend one.
  const entryPattern = /\(\s*(TAB_[A-Z_]+),\s*&\[([^\]]*)\]\s*,?\s*\)/g;
  const result: Record<string, string[]> = {};
  let entryMatch: RegExpExecArray | null;
  while ((entryMatch = entryPattern.exec(arrayBody))) {
    const tabKey = constNameToValue[entryMatch[1]];
    // The Rust ceiling names the Host by its role value, `host`; the browser's frozen context key
    // (AuthContextRole, Utils/AuthContext.ts) is still `super_admin`. Compare through that mapping.
    const roles = Array.from(entryMatch[2].matchAll(/"([a-z_]+)"/g)).map((m) =>
      m[1] === 'host' ? 'super_admin' : m[1]
    );
    result[tabKey] = roles;
  }
  return result;
}

describe('tab eligibility parity: frontend tabCatalog.tsx vs backend tab_permissions.rs', () => {
  it('matches exactly, key for key and role for role', () => {
    const rustEligibility = loadRustEligibility();
    const frontendKeys = Object.keys(TAB_ELIGIBILITY).sort();
    const rustKeys = Object.keys(rustEligibility).sort();

    expect(rustKeys).toEqual(frontendKeys);

    for (const tabKey of frontendKeys) {
      expect(rustEligibility[tabKey].slice().sort()).toEqual(
        [...TAB_ELIGIBILITY[tabKey as TabKey]].sort()
      );
    }
  });
});
