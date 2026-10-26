import * as fs from 'fs';
import * as path from 'path';

// MoreInLaw - Offline drafts a fix by searching these files' own comments for the words in a report, so
// each file behind one of its six web pages must open with a paragraph that says when it runs.
const SRC = path.resolve(__dirname, '../../components');
const RUST = path.resolve(__dirname, '../../../src-rust/src/components');

const FRONTEND = [
  'Admin/AdminMain.tsx',
  'Admin/Clients/ClientsPage.tsx',
  'Admin/Clients/bookingActions.ts',
  'Admin/Clients/clientRoster.ts',
  'Admin/Counsel/CounselPage.tsx',
  'Admin/Gain/GainPage.tsx',
  'Client/Home.tsx',
  'Client/Consultations.tsx',
  'Client/useMyConsultations.ts',
].map((f) => path.join(SRC, f));

const BACKEND = [
  'api/matters.rs',
  'api/referrals.rs',
  'api/bug_testing.rs',
  'database/booking_reschedule.rs',
  'database/database_query.rs',
  'database/database_admin.rs',
].map((f) => path.join(RUST, f));

const head = (file: string) => fs.readFileSync(file, 'utf8').split('\n').slice(0, 40).join('\n');

describe('MIL - Offline page summaries', () => {
  it.each(FRONTEND)('%s opens with a "This runs when" summary', (file) => {
    expect(head(file)).toMatch(/This runs when/);
  });

  it.each(BACKEND)('%s opens with a "This runs when" summary', (file) => {
    const top = head(file);
    expect(top).toMatch(/^\/\/!/m);
    expect(top).toMatch(/This runs when/);
  });
});
