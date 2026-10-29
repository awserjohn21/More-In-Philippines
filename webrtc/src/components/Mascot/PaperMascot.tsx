import type { CSSProperties, ReactNode } from "react";
import { MASCOT_FACES } from "./mascotFaces";
import type { SeasonalProp } from "../Landing/seasonal";
import type { Brows, Expression, MascotMood, Mouth } from "./mascotFaces";

// MoreInLaw - Offline's paper mascot, copied with its colours so it looks the same in both apps. Fixed
// constants on purpose: a Host's branding or the light/dark theme must never recolour it.
export const MASCOT = {
  paper: "#F1E9D2",
  paperDeep: "#E4DABC",
  ink: "#1A1210",
  blush: "#E79A86",
  gold: "#C9A24A",
  goldBright: "#E7B84F",
} as const;
const { paper, paperDeep, ink, blush, gold, goldBright } = MASCOT;

const BROWS: Record<Brows, string> = {
  worried: "M54 76 L64 73 M90 76 L80 73",
  kind: "M55 74 q5 -2 10 0 M79 74 q5 -2 10 0",
};

const Line = ({ d, w = 3, className }: { d: string; w?: number; className?: string }) => (
  <path className={className} d={d} fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
);

function MouthShape({ mouth }: { mouth: Mouth }) {
  switch (mouth) {
    case "small":
      return <Line d="M66 95 q6 5 12 0" />;
    case "wavy":
      return <Line d="M63 97 q3 -3 6 0 t6 0 t6 0" w={2.6} />;
    case "kind":
      return <Line d="M65 96 q7 4 14 0" />;
    default:
      return <Line d="M63 94 q9 9 18 0" />;
  }
}

function Face({ face }: { face: Expression }) {
  return (
    <>
      <g opacity={face.blush}>
        <ellipse cx="51" cy="91" rx="5.5" ry="3.2" fill={blush} />
        <ellipse cx="93" cy="91" rx="5.5" ry="3.2" fill={blush} />
      </g>
      {face.brows && <Line d={BROWS[face.brows]} w={2.4} />}
      <g className={face.looking ? "pm-look" : undefined}>
        <g className="pm-dots">
          <g className="pm-blink">
            <circle cx="60" cy="82" r="4.6" fill={ink} />
            <circle cx="84" cy="82" r="4.6" fill={ink} />
            <circle cx="61.7" cy="80.3" r="1.5" fill={paper} />
            <circle cx="85.7" cy="80.3" r="1.5" fill={paper} />
          </g>
        </g>
        <g className="pm-arcs">
          <Line d="M55 84 q5 -7 10 0" />
          <Line d="M79 84 q5 -7 10 0" />
        </g>
      </g>
      <MouthShape mouth={face.mouth} />
    </>
  );
}

const star = (x: number, y: number, r: number) =>
  `M${x} ${y - r} L${x + r * 0.25} ${y - r * 0.25} L${x + r} ${y} L${x + r * 0.25} ${y + r * 0.25} L${x} ${y + r} L${x - r * 0.25} ${y + r * 0.25} L${x - r} ${y} L${x - r * 0.25} ${y - r * 0.25} Z`;

const BURST = Array.from({ length: 7 }, (_, i) => {
  const a = (i / 7) * Math.PI * 2 - Math.PI / 2;
  return { x: Math.cos(a) * 46, y: Math.sin(a) * 40, gold: i % 2 === 1 };
});

// `held` is drawn inside the body so it hops with it; `loose` floats beside it.
// Held magnifying glass: the 404 page's prop, and the landing page's finder.
const MAGNIFIER = (
  <>
    <path className="pm-ink" d="M108 98 q16 6 32 -10" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
    <g className="pm-prop">
      <line className="pm-ink" x1="134" y1="78" x2="142" y2="88" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <circle cx="126" cy="70" r="11" fill={paperDeep} fillOpacity=".55" stroke={gold} strokeWidth="4" />
      <path d="M120 66 q3 -4 7 -4" fill="none" stroke={paper} strokeWidth="2" strokeLinecap="round" />
    </g>
  </>
);

const PROPS: Record<MascotMood, { held: ReactNode; loose: ReactNode }> = {
  notFound: {
    held: MAGNIFIER,
    loose: (
      <text className="pm-float" x="6" y="44" fontFamily="DM Mono, ui-monospace, monospace" fontSize="22" fontWeight="500" fill={gold}>?</text>
    ),
  },
  crashed: {
    held: (
      <g className="pm-prop" transform="rotate(-38 101 33)">
        <rect x="89" y="29" width="24" height="8" rx="4" fill={blush} />
        <rect x="98" y="29" width="6" height="8" fill={paperDeep} />
      </g>
    ),
    loose: (
      <g className="pm-float">
        <Line className="pm-ink" d="M14 34 l6 6 l-4 2 l6 6" w={2.4} />
        <Line className="pm-ink" d="M128 30 l-5 5 l4 2 l-5 5" w={2.4} />
      </g>
    ),
  },
  forbidden: {
    held: (
      <>
        <path className="pm-ink" d="M108 100 q10 2 14 -6" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
        <g className="pm-prop">
          <path d="M132 68 l13 5 v9 c0 9 -5 15 -13 19 c-8 -4 -13 -10 -13 -19 v-9 z" fill={gold} />
          <path d="M132 71 l9 3.5 v7 c0 6 -3.5 10.5 -9 13.5 z" fill={goldBright} opacity=".6" />
          <circle cx="132" cy="81" r="3" fill={ink} />
          <path d="M130.6 83 h2.8 l1 7 h-4.8 z" fill={ink} />
        </g>
      </>
    ),
    loose: null,
  },
  offline: {
    held: null,
    loose: (
      <g className="pm-prop">
        <g className="pm-turn">
          <rect className="pm-ink-fill" x="124" y="22" width="22" height="3.5" rx="1.75" fill={ink} />
          <rect className="pm-ink-fill" x="124" y="50" width="22" height="3.5" rx="1.75" fill={ink} />
          <path d="M127 25.5 h16 c0 7 -6 9 -6 12 c0 3 6 5 6 12 h-16 c0 -7 6 -9 6 -12 c0 -3 -6 -5 -6 -12 z" className="pm-ink" fill={paperDeep} stroke={ink} strokeWidth="2" />
          <path d="M130 48 c1 -4 4 -5 5 -7 c1 2 4 3 5 7 z" fill={goldBright} />
          <path d="M131 29 h8 c-1 3 -3 4 -4 5 c-1 -1 -3 -2 -4 -5 z" fill={goldBright} />
        </g>
      </g>
    ),
  },
  // The 404 page's magnifying glass without its floating "?": searching, not lost.
  finder: { held: MAGNIFIER, loose: null },
  helper: {
    held: (
      <>
        <path className="pm-ink" d="M108 98 q10 2 16 -8" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
        <g className="pm-prop">
          <line className="pm-ink" x1="122" y1="94" x2="138" y2="70" stroke={ink} strokeWidth="4" strokeLinecap="round" />
          <line x1="138" y1="70" x2="141" y2="65.5" stroke={gold} strokeWidth="6" strokeLinecap="round" />
          <ellipse cx="144" cy="60" rx="4" ry="6.5" transform="rotate(34 144 60)" fill={goldBright} />
        </g>
      </>
    ),
    // Paint dots, the Host's palette in waiting.
    loose: (
      <g className="pm-float">
        <circle cx="12" cy="40" r="4.5" fill={blush} />
        <circle cx="25" cy="29" r="3.4" fill={gold} />
        <circle cx="8" cy="24" r="2.8" fill={goldBright} />
      </g>
    ),
  },
};

// A seasonal prop replaces the held one: a parol (five-point star lantern) or a year sign.
const SeasonalHeld = ({ prop }: { prop: SeasonalProp }) => (
  <>
    <path className="pm-ink" d="M108 98 q16 6 30 -8" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
    <g className="pm-prop">
      {prop.kind === "parol" ? (
        <>
          <line className="pm-ink" x1="138" y1="90" x2="138" y2="76" stroke={ink} strokeWidth="1.5" />
          <path d="M138 52 L142 65 L156 65 L145 73 L149 87 L138 79 L127 87 L131 73 L120 65 L134 65 Z" fill={goldBright} stroke={gold} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M138 87 l-3 8 M138 87 v9 M138 87 l3 8" fill="none" stroke={blush} strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <line className="pm-ink" x1="138" y1="90" x2="138" y2="62" stroke={ink} strokeWidth="3" strokeLinecap="round" />
          <rect x="120" y="44" width="36" height="20" rx="3" fill={paperDeep} stroke={gold} strokeWidth="2" />
          <text x="138" y="58" textAnchor="middle" fontFamily="DM Mono, ui-monospace, monospace" fontSize="11" fontWeight="600" fill={ink}>{prop.text}</text>
        </>
      )}
    </g>
  </>
);

/** Draws one mascot mood. Place it inside an element carrying `mascotSx`. */
export default function PaperMascot({ mood, booping = false, prop = null }: { mood: MascotMood; booping?: boolean; prop?: SeasonalProp | null }) {
  const face = MASCOT_FACES[mood];
  const { held: moodHeld, loose } = PROPS[mood];
  const held = prop ? <SeasonalHeld prop={prop} /> : moodHeld;
  return (
    <svg viewBox="-18 4 180 136" role="img" aria-label={face.label}>
      <circle className="pm-halo" cx="72" cy="74" r="58" />
      <g
        className={booping ? "pm-booping" : undefined}
        style={{ "--pace": face.pace, "--lift": face.lift } as CSSProperties}
      >
        <ellipse className="pm-shadow" cx="72" cy="128" rx="46" ry="6" />
        <g className="pm-hopper">
          <g className="pm-pop">
            <g className="pm-squash">
              <g className={face.sway ? "pm-tilt" : undefined}>
                <path className="pm-body" d="M40 20 h52 l18 18 v80 a6 6 0 0 1 -6 6 h-64 a6 6 0 0 1 -6 -6 v-92 a6 6 0 0 1 6 -6 z" fill={paper} />
                <path className="pm-flap pm-body" d="M92 20 v14 a4 4 0 0 0 4 4 h14 z" fill={paperDeep} />
                <rect x="46" y="44" width="38" height="4" rx="2" fill={paperDeep} />
                <rect x="46" y="54" width="52" height="4" rx="2" fill={paperDeep} />
                <Face face={face} />
                {held}
              </g>
            </g>
          </g>
        </g>
        {loose}
        {booping &&
          BURST.map((b, i) => (
            <path
              key={i}
              className="pm-burst"
              style={{ "--bx": `${b.x}px`, "--by": `${b.y}px` } as CSSProperties}
              d={star(72, 60, 4)}
              fill={b.gold ? gold : goldBright}
            />
          ))}
      </g>
    </svg>
  );
}
