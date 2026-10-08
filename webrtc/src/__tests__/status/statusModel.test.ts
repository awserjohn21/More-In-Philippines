import { classifyDay, dayTooltip, overallHeadline, uptimeOf } from '../../components/Status/statusModel';

describe('status page model', () => {
  it('classifies a day by how much of it was down', () => {
    expect(classifyDay({ date: '2026-10-01', up: 0, degraded: 0, down: 0 })).toBe('nodata');
    expect(classifyDay({ date: '2026-10-01', up: 1440, degraded: 0, down: 0 })).toBe('up');
    expect(classifyDay({ date: '2026-10-01', up: 1400, degraded: 40, down: 0 })).toBe('degraded');
    expect(classifyDay({ date: '2026-10-01', up: 1430, degraded: 0, down: 10 })).toBe('degraded');
    expect(classifyDay({ date: '2026-10-01', up: 1000, degraded: 0, down: 440 })).toBe('down');
  });

  it('describes a day in minutes, one probe being one minute', () => {
    expect(dayTooltip({ date: '2026-10-01', up: 0, degraded: 0, down: 0 })).toMatch(/No data/);
    expect(dayTooltip({ date: '2026-10-01', up: 1430, degraded: 5, down: 5 })).toMatch(
      /5 min degraded, 5 min down/,
    );
    expect(dayTooltip({ date: '2026-10-01', up: 10, degraded: 0, down: 0 })).toMatch(/No issues/);
  });

  it('names the affected components in the headline', () => {
    expect(overallHeadline('operational', [])).toBe('All systems operational');
    expect(overallHeadline('partial_outage', ['Nostr relays'])).toBe('Outage: Nostr relays');
    expect(overallHeadline('degraded', ['Video consultations', 'Nostr relays'])).toBe(
      'Degraded performance: Video consultations, Nostr relays',
    );
  });

  it('computes uptime over only the days shown, ignoring days with no data', () => {
    expect(uptimeOf([])).toBeNull();
    expect(uptimeOf([{ date: '2026-10-01', up: 0, degraded: 0, down: 0 }])).toBeNull();
    expect(
      uptimeOf([
        { date: '2026-10-01', up: 90, degraded: 5, down: 5 },
        { date: '2026-10-02', up: 0, degraded: 0, down: 0 },
      ]),
    ).toBe(95);
  });
});
