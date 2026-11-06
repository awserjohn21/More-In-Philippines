import * as fs from 'fs';
import * as path from 'path';

/**
 * A client signed in through the MoreInLaw app (or a browser extension) has no nsec in this
 * page's storage, on purpose: the key stays in the app's vault. Book on the Lawyers directory
 * page used to require one and sent such clients to /login, which bounced them to the full
 * portal (/home) with no booking made. Booking runs on the server session; the client's key
 * is never needed, and `requireClient` already checks the session before Book runs.
 */
const calendar = fs.readFileSync(
  path.join(__dirname, '../../components/Client/Calendar/calendar.tsx'),
  'utf-8',
);
const handleBook = calendar.slice(
  calendar.indexOf('const handleBookAppointment'),
  calendar.indexOf('const handleSendCustomDM'),
);

describe('Book on the Lawyers directory page', () => {
  it('found the Book handler to check', () => {
    expect(handleBook.length).toBeGreaterThan(100);
  });

  it('does not require a private key in this browser', () => {
    expect(handleBook).not.toMatch(/nsec/);
    expect(handleBook).not.toMatch(/accountInfo/);
  });

  it('does not send a signed-in client to the login page', () => {
    expect(handleBook).not.toMatch(/\/login/);
  });

  it('still opens the payment step', () => {
    expect(handleBook).toMatch(/setShowPaymentModal\(true\)/);
  });

  it('is only reachable through the client-session check', () => {
    expect(calendar).toMatch(/requireClient\(handleBookAppointment\)/);
    expect(calendar).not.toMatch(/onClick=\{handleBookAppointment\}/);
  });
});
