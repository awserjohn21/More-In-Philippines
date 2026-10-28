export type Mouth = "smile" | "small" | "wavy" | "kind";
export type Brows = "worried" | "kind";

export type StatusFace = "notFound" | "crashed" | "forbidden" | "offline";
/** Every mood the mascot can draw: the status pages plus the Branding page's helper. */
export type MascotMood = StatusFace | "helper" | "finder";

export type Expression = {
  mouth: Mouth;
  brows?: Brows;
  looking?: boolean;
  sway?: "tilt";
  blush: number;
  /** Multiplies LIVELY.beatS: above 1 is slower, below 1 is quicker. */
  pace: number;
  /** Multiplies LIVELY.hopPx. */
  lift: number;
  label: string;
};

export const LIVELY = { hopPx: 6.3, squash: 0.06, beatS: 1.7 } as const;

// Mood per status page: searching for a 404, worried and slow for a crash, kind for a refusal,
// patient for an unreachable server.
export const STATUS_FACES: Record<StatusFace, Expression> = {
  notFound: { mouth: "small", looking: true, sway: "tilt", blush: 0.5, pace: 1, lift: 1, label: "Paper mascot peering through a magnifying glass" },
  crashed: { mouth: "wavy", brows: "worried", blush: 0.35, pace: 1.4, lift: 0.6, label: "Worried paper mascot with a plaster on its folded corner" },
  forbidden: { mouth: "kind", brows: "kind", blush: 0.5, pace: 1.4, lift: 0.5, label: "Kind paper mascot holding a gold shield with a keyhole" },
  offline: { mouth: "small", looking: true, blush: 0.5, pace: 1.6, lift: 0.5, label: "Paper mascot watching an hourglass turn" },
};

export const MASCOT_FACES: Record<MascotMood, Expression> = {
  ...STATUS_FACES,
  helper: { mouth: "smile", sway: "tilt", blush: 0.6, pace: 1.1, lift: 0.8, label: "Paper mascot holding a paintbrush, helping with your branding" },
  finder: { mouth: "smile", looking: true, blush: 0.6, pace: 1.2, lift: 0.8, label: "Paper mascot with a magnifying glass, helping you find a lawyer" },
};
