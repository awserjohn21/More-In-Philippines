// Shapes and pure helpers for the public status page. Kept apart from the page so the tick
// colouring and wording are testable without rendering, and free of `config/api` because that
// reads `import.meta.env`, which jest cannot parse.

export type ComponentState = 'up' | 'degraded' | 'down' | 'unknown';
export type OverallState = 'operational' | 'degraded' | 'partial_outage' | 'major_outage' | 'unknown';
export type DayState = 'up' | 'degraded' | 'down' | 'nodata';

export interface DayUptime {
  date: string;
  up: number;
  degraded: number;
  down: number;
}

export interface ComponentStatus {
  key: string;
  name: string;
  status: ComponentState;
  latencyMs: number | null;
  detail: string | null;
  checkedAt: string | null;
  uptimePercent: number | null;
  days: DayUptime[];
}

export interface Incident {
  id: number;
  title: string;
  body: string;
  impact: 'minor' | 'major' | 'critical' | 'maintenance';
  state: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  component: string | null;
  startedAt: string;
  resolvedAt: string | null;
  updatedAt: string;
}

export interface StatusResponse {
  overall: OverallState;
  generatedAt: string;
  components: ComponentStatus[];
  incidents: Incident[];
}

// Five percent of a day is about 72 minutes: below that a day reads as a blip, not an outage,
// which matches how the reference status pages colour their bars.
const DOWN_SHARE_FOR_RED = 0.05;

export function classifyDay(day: DayUptime): DayState {
  const total = day.up + day.degraded + day.down;
  if (total === 0) return 'nodata';
  if (day.down / total >= DOWN_SHARE_FOR_RED) return 'down';
  if (day.down > 0 || day.degraded > 0) return 'degraded';
  return 'up';
}

function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Percentage of samples that were not down; null when the window has no samples at all. */
export function uptimeOf(days: DayUptime[]): number | null {
  let total = 0;
  let down = 0;
  for (const d of days) {
    total += d.up + d.degraded + d.down;
    down += d.down;
  }
  return total === 0 ? null : ((total - down) / total) * 100;
}

export function dayTooltip(day: DayUptime): string {
  const total = day.up + day.degraded + day.down;
  const date = formatDate(day.date);
  if (total === 0) return `${date}: No data`;
  const uptime = (((total - day.down) / total) * 100).toFixed(2);
  const issues: string[] = [];
  if (day.degraded > 0) issues.push(`${day.degraded} min degraded`);
  if (day.down > 0) issues.push(`${day.down} min down`);
  return `${date}: ${uptime}% uptime. ${issues.length ? issues.join(', ') : 'No issues'}`;
}

export function overallHeadline(overall: OverallState, affected: string[]): string {
  const list = affected.join(', ');
  switch (overall) {
    case 'operational':
      return 'All systems operational';
    case 'degraded':
      return `Degraded performance: ${list}`;
    case 'partial_outage':
      return `Outage: ${list}`;
    case 'major_outage':
      return 'Major outage: all services affected';
    default:
      return 'Status unknown: no recent checks';
  }
}

/** What each part covers, in a client's words: "file storage" alone told nobody whether
 *  their documents or their chat photos were affected. Keyed like the backend's components. */
export const COMPONENT_DESCRIPTION: Record<string, string> = {
  api: 'Signing in, your account, and loading your documents and requests.',
  video: 'Starting and joining video consultations, and shared notes during a call.',
  storage: 'Photos and files sent in chat. The messages themselves travel over the Nostr relays.',
  relays: 'The network that delivers chat messages, profiles and lawyer listings.',
};

export const STATE_LABEL: Record<ComponentState, string> = {
  up: 'Operational',
  degraded: 'Degraded',
  down: 'Outage',
  unknown: 'No data',
};
