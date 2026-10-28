import * as fs from 'fs';
import * as path from 'path';

/**
 * A client reaches a lawyer's booking page two ways: the dashboard's cards (/book/:id,
 * BookingPage) and the Lawyers directory (/lawyers/:id/bookings, the Calendar page). Only the
 * Pro Bono page at /screening/certificate-indigency knows the account's country and asks a
 * client outside the Philippines for a short note instead of a barangay certificate. On
 * 2026-10-28 the directory path still opened its own Philippines-only dialog, so a client in
 * Japan was asked for a Certificate of Indigency. Both doors must lead to the same page.
 */
const read = (rel: string) => fs.readFileSync(path.join(__dirname, '../../components', rel), 'utf-8');

const PRO_BONO_PAGE = /navigate\(\s*['"]\/screening\/certificate-indigency['"]\s*,\s*\{\s*state:\s*\{\s*lawyer\s*\}\s*\}\s*\)/;

describe('Pro Bono entry points', () => {
  it('the dashboard booking page opens the country-aware Pro Bono page', () => {
    expect(read('Client/BookingPage.tsx')).toMatch(PRO_BONO_PAGE);
  });

  it('the Lawyers directory booking page opens the same Pro Bono page', () => {
    expect(read('Client/Calendar/calendar.tsx')).toMatch(PRO_BONO_PAGE);
  });

  it('the directory page no longer opens its Philippines-only dialog from the button', () => {
    expect(read('Client/Calendar/calendar.tsx')).not.toMatch(/setIsProBonoOpen\(\s*true\s*\)/);
  });
});
