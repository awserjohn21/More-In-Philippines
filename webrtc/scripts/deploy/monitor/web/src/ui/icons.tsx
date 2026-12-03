// Status shapes and small glyphs. Every status pairs its colour with a shape and a word,
// so a failed run reads as failed without colour too.
import type { Kind } from '../lib/kinds'

// Outline status icons; tone() is the matching pill and banner class.
const SHAPES: Record<string, string> = {
  ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 10"/>',
  bad: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  run: '<circle cx="12" cy="12" r="9" stroke-dasharray="4 3"/><circle cx="12" cy="12" r="3"/>',
  idle: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  queued: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
}
const TONE: Record<Kind, string> = { success: 'ok', failure: 'bad', warning: 'warn', queued: 'warn', running: 'run', info: 'run', neutral: 'muted' }
export const tone = (k: Kind) => TONE[k] || 'muted'
const SHAPE_OF: Record<Kind, string> = { success: 'ok', failure: 'bad', warning: 'warn', queued: 'queued', running: 'run', info: 'run', neutral: 'idle' }

export function St({ kind, shape }: { kind: Kind; shape?: string }) {
  return <svg className={'ic ' + tone(kind)} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SHAPES[shape || SHAPE_OF[kind]] || SHAPES.idle }} />
}

const UI: Record<string, string> = {
  calendar: '<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/>',
  stopwatch: '<circle cx="8" cy="9" r="5.25"/><path d="M8 9V6.5M6.5 1.75h3"/>',
  chevron: '<path d="M6 4l4 4-4 4"/>',
  dots: '<circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/>',
  back: '<path d="M13 8H3M7 4L3 8l4 4"/>',
  commit: '<circle cx="8" cy="8" r="2.5"/><path d="M1.5 8h4M10.5 8h4"/>',
  deploy: '<path d="M8 10.5V2.5M4.75 5.75 8 2.5l3.25 3.25M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  arrow: '<path d="M1 8h13M10 4l4 4-4 4"/>',
}
export function Ui({ name, className = '' }: { name: string; className?: string }) {
  return <svg className={'ui ' + className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: UI[name] }} />
}

const NAV: Record<string, string> = {
  overview: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  ci: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l5.5-3.5z"/>',
  deploys: '<path d="M12 3v12M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  docker: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
  host: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  projects: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4M13 4l-2 2 2 2"/>',
  connection: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  logo: '<path d="M4 13h3l2-5 3 9 2-6 1.5 2H20"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6"/>',
}
export function NavIcon({ name }: { name: string }) {
  return <svg className="ic" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: NAV[name] }} />
}