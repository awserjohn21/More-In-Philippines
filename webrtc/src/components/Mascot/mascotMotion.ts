import { useCallback, useEffect, useRef, useState } from "react";
import { LIVELY } from "./mascotFaces";

const BOOP_MS = 720;

// Turns on for BOOP_MS after a tap. A second tap restarts it: the class has to come off for a
// frame, or the browser sees no change and the wobble does not play again.
export function useBoop() {
  const [booping, setBooping] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      cancelAnimationFrame(frame.current ?? 0);
    },
    [],
  );
  const boop = useCallback(() => {
    window.clearTimeout(timer.current);
    cancelAnimationFrame(frame.current ?? 0);
    setBooping(false);
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => {
        setBooping(true);
        timer.current = window.setTimeout(() => setBooping(false), BOOP_MS);
      });
    });
  }, []);
  return { booping, boop };
}

const { hopPx, squash, beatS } = LIVELY;
const beat = `calc(${beatS}s * var(--pace))`;

// Spread into the sx of the element that wraps the mascot. `--halo` is the soft disc that keeps
// the cream body visible on a cream page; the caller supplies it from the theme.
export const mascotSx = {
  "& svg": { display: "block", width: 176, maxWidth: "100%", height: "auto", overflow: "visible" },
  "& .pm-shadow": { fill: "var(--floor)", transformOrigin: "72px 128px", animation: `pmShadow ${beat} ease-in-out infinite` },
  "& .pm-halo": { fill: "var(--halo)" },
  "& .pm-hopper": { animation: `pmHop ${beat} infinite` },
  "& .pm-squash": { transformOrigin: "72px 124px", animation: `pmSquash ${beat} ease-in-out infinite` },
  "& .pm-pop": { transformOrigin: "72px 124px", animation: "pmPopIn .62s cubic-bezier(.3,1.3,.5,1) both" },
  "& .pm-prop": { transformBox: "fill-box", transformOrigin: "center", animation: "pmPropIn .55s cubic-bezier(.3,1.5,.5,1) .14s both" },
  "& .pm-tilt": { transformOrigin: "72px 124px", animation: "pmTilt 3.6s ease-in-out infinite" },
  "& .pm-blink": { transformBox: "fill-box", transformOrigin: "center", animation: "pmBlink 4.2s infinite" },
  "& .pm-look": { animation: "pmLook 4s ease-in-out infinite" },
  "& .pm-flap": { transformOrigin: "92px 38px", animation: "pmFlap 3s ease-in-out infinite" },
  "& .pm-float": { animation: "pmFloat 2.6s ease-in-out infinite" },
  "& .pm-turn": { transformBox: "fill-box", transformOrigin: "center", animation: "pmTurn 3.2s ease-in-out infinite" },
  "& .pm-arcs": { opacity: 0 },
  "& .pm-booping .pm-dots": { opacity: 0 },
  "& .pm-booping .pm-arcs": { opacity: 1 },
  "& .pm-booping .pm-squash": { animation: "pmBoop .6s cubic-bezier(.3,1.6,.5,1)" },
  "& .pm-burst": { transformBox: "fill-box", transformOrigin: "center", animation: "pmBurst .7s ease-out forwards" },
  "@keyframes pmHop": {
    "0%, 12%": { transform: "translateY(0)", animationTimingFunction: "cubic-bezier(.2,.7,.4,1)" },
    "55%": { transform: `translateY(calc(${hopPx} * var(--lift) * -1px))`, animationTimingFunction: "cubic-bezier(.6,0,.8,.4)" },
    "100%": { transform: "translateY(0)" },
  },
  "@keyframes pmSquash": {
    "0%": { transform: `scale(${1 + squash}, ${1 - squash})` },
    "14%": { transform: `scale(${1 - squash * 0.6}, ${1 + squash * 0.8})` },
    "55%": { transform: "scale(1, 1)" },
    "90%": { transform: `scale(${1 - squash * 0.4}, ${1 + squash * 0.5})` },
    "100%": { transform: `scale(${1 + squash}, ${1 - squash})` },
  },
  "@keyframes pmShadow": {
    "0%, 12%, 100%": { transform: "scale(1)", opacity: 1 },
    "55%": { transform: "scale(.72)", opacity: 0.55 },
  },
  "@keyframes pmPopIn": {
    "0%": { transform: "translateY(-16px) scale(.7, 1.25)", opacity: 0 },
    "35%": { transform: "translateY(0) scale(1.14, .86)", opacity: 1 },
    "60%": { transform: "scale(.95, 1.06)" },
    "80%": { transform: "scale(1.03, .97)" },
    "100%": { transform: "scale(1)" },
  },
  "@keyframes pmPropIn": {
    "0%": { transform: "scale(0) rotate(-25deg)", opacity: 0 },
    "60%": { transform: "scale(1.15) rotate(6deg)", opacity: 1 },
    "100%": { transform: "scale(1) rotate(0)" },
  },
  "@keyframes pmTilt": { "0%, 100%": { transform: "rotate(-3deg)" }, "50%": { transform: "rotate(3deg)" } },
  "@keyframes pmBlink": {
    "0%, 88%, 100%": { transform: "scaleY(1)" },
    "91%": { transform: "scaleY(.1)" },
    "94%": { transform: "scaleY(1)" },
  },
  "@keyframes pmLook": { "0%, 100%": { transform: "translateX(-3px)" }, "50%": { transform: "translateX(4px)" } },
  "@keyframes pmFlap": {
    "0%, 70%, 100%": { transform: "scale(1)" },
    "80%": { transform: "scale(.78, .88)" },
    "90%": { transform: "scale(1.06)" },
  },
  "@keyframes pmFloat": {
    "0%, 100%": { transform: "translateY(0)", opacity: 0.9 },
    "50%": { transform: "translateY(-5px)", opacity: 1 },
  },
  "@keyframes pmTurn": { "0%, 40%": { transform: "rotate(0)" }, "60%, 100%": { transform: "rotate(180deg)" } },
  "@keyframes pmBoop": {
    "0%": { transform: "rotate(0) scale(1)" },
    "20%": { transform: "rotate(-8deg) scale(1.1, .9)" },
    "45%": { transform: "rotate(6deg) scale(.95, 1.08)" },
    "70%": { transform: "rotate(-3deg) scale(1.02, .98)" },
    "100%": { transform: "rotate(0) scale(1)" },
  },
  "@keyframes pmBurst": {
    from: { transform: "translate(0, 0) scale(.3)", opacity: 1 },
    to: { transform: "translate(var(--bx), var(--by)) scale(1) rotate(90deg)", opacity: 0 },
  },
  "@media (prefers-reduced-motion: reduce)": {
    "& *": { animation: "none !important" },
    "& .pm-burst": { display: "none" },
  },
};
