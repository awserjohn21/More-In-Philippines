import * as fs from 'fs';
import * as path from 'path';

/**
 * Clients see "Join conference" only while the lawyer's app pings. It pinged only from the
 * Dashboard and the room, so a lawyer on Calendar, Clients, Messages, Gain or Profile vanished
 * from clients' cards within 150 seconds (reported 2026-11-06). Both lawyer layouts must ping.
 */
const read = (rel: string) => fs.readFileSync(path.join(__dirname, '../../components', rel), 'utf-8');

describe('lawyer presence on every lawyer page', () => {
  it('the desktop lawyer layout pings', () => {
    const routes = read('Routes/Routes.tsx');
    const layout = routes.slice(routes.indexOf('function LawyerLayout()'), routes.indexOf('function LawyerLayout()') + 1500);
    expect(layout).toMatch(/<LawyerPresencePing \/>/);
  });

  it('the phone app lawyer layout pings', () => {
    const embed = read('Routes/EmbedLayouts.tsx');
    const layout = embed.slice(embed.indexOf('export function EmbedLawyerLayout'), embed.indexOf('export function EmbedClientLayout'));
    expect(layout).toMatch(/<LawyerPresencePing \/>/);
  });
});
