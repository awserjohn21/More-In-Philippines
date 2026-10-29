/** What the landing mascot says, in turn. Keep each line short and true of the app. */
export const LANDING_TIPS = [
  'Every lawyer here is verified. Use Filter or a practice area to find the right one.',
  "Can't afford a lawyer? Pro Bono help is free for clients who qualify.",
  'Pick a practice area on the right to see only those lawyers.',
  'Use the page arrows under the list to meet more lawyers.',
  'Log in to book a consultation with any lawyer you like.',
  'Your chats with your lawyer are end-to-end encrypted.',
  'Are you a lawyer? Apply to join from the Get started card.',
] as const;

/** How long each tip stays before the next (ms). */
export const TIP_MS = 8000;

// Up, right, down, down, down: the mascot takes the floor with one of these.
export const OBJECTION_KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown'];
export const OBJECTION_LINES = [
  'Injection, your honor!',
  'Objection! …I forgot why.',
  'Overruled. By me. A piece of paper.',
  'Sustained. Very sustained.',
  'Let the record show I am adorable.',
  'No further questions, your honor.',
  'I plead the fifth… draft.',
  'Res ipsa loquitur. The paper speaks for itself.',
  "Habeas corpus? I don't even have a corpus.",
  'Court is now in recess. Snack break.',
  'Pro bono? Pro boop-o.',
  'Exhibit A: me.',
];

// Said once the pointer has rested on the mascot this long without moving.
export const STARE_MS = 10000;
export const STARE_LINE = "…you've been staring. Are you cross-examining me?";

/** A random line, never the one said last. */
export function pickLine(lines: string[], previous: string | null, random: () => number = Math.random): string {
  const pool = lines.length > 1 ? lines.filter((l) => l !== previous) : lines;
  return pool[Math.floor(random() * pool.length)];
}
