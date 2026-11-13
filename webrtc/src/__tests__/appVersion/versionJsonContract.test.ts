// Guards the file the MoreInLaw Android app reads to learn a new version is out. If it is
// malformed, too long or names the wrong product, phones show "Could not check" on the Update
// app page or reject the notes. This runs when someone edits public/app/version.json, and the
// symptom they would report is that people are never offered an update or see odd release notes.
import * as fs from 'fs';
import * as path from 'path';

const file = path.join(__dirname, '../../../public/app/version.json');
const raw = fs.readFileSync(file, 'utf-8');
const parsed = JSON.parse(raw) as Record<string, unknown>;

describe('public/app/version.json (release contract with the Android app)', () => {
  it('is under 16 KB', () => {
    expect(Buffer.byteLength(raw)).toBeLessThan(16 * 1024);
  });

  it('has exactly version and notes, both strings', () => {
    expect(Object.keys(parsed).sort()).toEqual(['notes', 'version']);
    expect(typeof parsed.version).toBe('string');
    expect(typeof parsed.notes).toBe('string');
  });

  it('version is digits and dots', () => {
    expect(parsed.version).toMatch(/^\d+(\.\d+)*$/);
  });

  it('notes are at most 500 characters', () => {
    expect((parsed.notes as string).length).toBeLessThanOrEqual(500);
  });

  it('notes are plain text, no HTML or Markdown', () => {
    const notes = parsed.notes as string;
    expect(notes).not.toMatch(/<\/?[a-z!]/i);
    expect(notes).not.toMatch(/\*\*|__|`|^#{1,6}\s|\[[^\]]*\]\(/m);
  });

  it('notes say MoreInLaw, never the internal product names', () => {
    const notes = parsed.notes as string;
    expect(notes).not.toMatch(/vision\s?drafter|auto\s?drafter/i);
    expect(notes).not.toMatch(/\b(Offline|Online)\b/);
  });
});
