import { timeZoneToCountry } from '../../components/Calendar/timezone';

describe('timeZoneToCountry', () => {
  it.each([
    // Existing coverage
    ['Asia/Manila', 'PH'],
    ['America/New_York', 'US'],
    ['Europe/London', 'GB'],
    // Multi-zone country gap-fill (US/CA/AU)
    ['America/Phoenix', 'US'],
    ['America/Edmonton', 'CA'],
    ['America/Winnipeg', 'CA'],
    ['America/Regina', 'CA'],
    ['America/Toronto', 'CA'],
    ['Australia/Adelaide', 'AU'],
    ['Australia/Sydney', 'AU'],
    // Broadened coverage: Africa
    ['Africa/Kinshasa', 'CD'],
    ['Africa/Khartoum', 'SD'],
    // Broadened coverage: South/Central America + Caribbean
    ['America/Caracas', 'VE'],
    ['America/Montevideo', 'UY'],
    ['America/Havana', 'CU'],
    // Broadened coverage: Middle East
    ['Asia/Baghdad', 'IQ'],
    ['Asia/Tehran', 'IR'],
    ['Asia/Beirut', 'LB'],
    // Broadened coverage: South/Southeast Asia
    ['Asia/Colombo', 'LK'],
    ['Asia/Kathmandu', 'NP'],
  ])('maps %s to %s', (timeZone, expected) => {
    expect(timeZoneToCountry(timeZone)).toBe(expected);
  });

  it('returns null for an unmapped timezone', () => {
    expect(timeZoneToCountry('Etc/Unknown')).toBeNull();
  });
});
