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

// Up, right, down, down, down: the mascot's one courtroom line.
export const OBJECTION_KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown'];
export const OBJECTION_LINE = 'Injection, your honor!';
