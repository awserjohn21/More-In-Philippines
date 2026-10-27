import { practicingSinceError } from '../../components/Utils/practicingSince';

describe('practicingSinceError', () => {
  test('blank is fine: the year is optional', () => {
    expect(practicingSinceError('', 2026)).toBeNull();
    expect(practicingSinceError('   ', 2026)).toBeNull();
  });

  test('accepts 1900 up to the current year', () => {
    expect(practicingSinceError('1900', 2026)).toBeNull();
    expect(practicingSinceError('2014', 2026)).toBeNull();
    expect(practicingSinceError('2026', 2026)).toBeNull();
  });

  test('rejects partial, early, future and non-numeric years with one message', () => {
    const message = 'Enter a year from 1900 to 2026, or leave it blank.';
    for (const bad of ['2', '201', '1899', '2027', '2099', '20a4', '20140']) {
      expect(practicingSinceError(bad, 2026)).toBe(message);
    }
  });
});
