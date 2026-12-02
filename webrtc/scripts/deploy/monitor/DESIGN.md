---
name: Deploy Monitor
description: Live type specimen of MoreInLaw's CI and deploys; weight is progress.
colors:
  paper: "#f2f3f0"
  paper-raised: "#fafaf8"
  paper-shade: "#e4e5e0"
  hairline: "#d3d4ce"
  ink: "#0e0e0e"
  ink-muted: "#55574f"
  ghost: "#8e9088"
  foundry-violet: "#3d2bff"
  on-violet: "#ffffff"
  failed-red: "#d92b26"
  degraded-amber: "#9a6500"
  passed-green: "#1e7f45"
  bar-ink: "#0e0e0e"
  bar-paper: "#f2f3f0"
  bar-red: "#ff6b66"
  bar-green: "#5bd08c"
typography:
  display:
    fontFamily: "Recursive, system-ui, sans-serif"
    fontSize: "clamp(112px, 12.5vw, 208px)"
    fontWeight: 300
    lineHeight: 0.88
    letterSpacing: "-0.045em"
    fontVariation: "'wght' 300..1000 (set from progress)"
  glyph:
    fontFamily: "Recursive, system-ui, sans-serif"
    fontSize: "64px"
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontVariation: "'wght' 300..1000 (set from duration)"
  headline:
    fontFamily: "Recursive, ui-monospace, monospace"
    fontSize: "clamp(30px, 3.2vw, 46px)"
    fontWeight: 620
    lineHeight: 1.05
    letterSpacing: "-0.03em"
    fontVariation: "'MONO' 1, 'wght' 620"
  title:
    fontFamily: "Recursive, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.25
  body:
    fontFamily: "Recursive, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  readout:
    fontFamily: "Recursive, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    fontFeature: "'tnum'"
    fontVariation: "'MONO' 1"
  label:
    fontFamily: "Recursive, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 700
    letterSpacing: "0.12em"
    fontVariation: "'MONO' 1, 'wght' 700"
rounded:
  none: "0"
spacing:
  row: "11px"
  stack: "18px"
  rail-x: "22px"
  page-x: "36px"
  column: "36px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "7px 13px"
  button-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "7px 13px"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.failed-red}"
    rounded: "{rounded.none}"
    padding: "7px 13px"
  segment-pressed:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "5px 9px"
  status-bar:
    backgroundColor: "{colors.bar-ink}"
    textColor: "{colors.bar-paper}"
    rounded: "{rounded.none}"
    padding: "12px 16px"
  input:
    backgroundColor: "{colors.paper-raised}"
    textColor: "{colors.ink}"
    typography: "{typography.readout}"
    rounded: "{rounded.none}"
    padding: "8px 10px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    typography: "{typography.readout}"
    rounded: "{rounded.none}"
    padding: "0 6px"
---

# Design System: Deploy Monitor

## Overview

**Creative North Star: "The Live Type Specimen"**

The monitor is a specimen sheet for one variable typeface, printed live. The axis that a foundry would show off, weight, is wired to the data: a runner's jobs-done figure goes from hairline (wght 300) to black (wght 1000) as the run advances, and each finished run's glyph is as heavy as the run was long. The page carries no cards or tiles. Paper, ink and hairline rules hold the structure, size and weight set the hierarchy, and colour signals state only.

Density is an operator's: a 208px text rail, a sticky crumb bar, and one column of hairline-ruled sections that start with the two runner figures. A black status bar at the top of every page is the one solid block. It names what is held and why. State changes snap: weight transitions run in two steps, and pulses blink in two steps. Nothing eases.

Four themes share the same type and structure: Auto (follows the OS), Light (paper), Dark (ink ground, paper type) and Miku (charcoal, teal and pink, kept at the user's request). A theme only reassigns the custom properties in `tokens.css`.

**Key Characteristics:**
- One family, Recursive. The sans axis sets prose and the MONO axis sets every hash, time and readout.
- Variable weight encodes quantity: progress, duration, load.
- Hairline rules, 2px ink top rules for section openers, zero radius everywhere.
- One violet, for live progress, focus and links only.
- State colour rides with a shape and a word, never alone.

## Colors

Paper and ink with a single foundry violet. Red, amber and green appear only as status, at the size of a dot, a rule or a figure.

### Primary
- **Foundry Violet** (foundry-violet): live progress only. The running figure, the progress axis line, the running step, focus rings, text selection, and hover on a linked figure. Dark: #8f84ff. Miku: light teal #86cecb.

### Tertiary (status)
- **Failed Red** (failed-red): failed figures and glyphs, the proof block's top rule, error log lines, danger buttons. Dark #ff5a54, Miku #ff6fae.
- **Degraded Amber** (degraded-amber): warnings, stale or offline dots, warning cue rules. Dark #e0a526, Miku #ffd166.
- **Passed Green** (passed-green): passed icons and live dots. Dark #4cc47e, Miku #93e6aa.

### Neutral
- **Paper** (paper): the page ground. Dark #0e0e0e, Miku #2a2d30.
- **Raised Paper** (paper-raised): popovers, menus, the log, inputs, the selected run in a list.
- **Paper Shade** (paper-shade): inner row dividers, the track behind phase bars, hover fill.
- **Hairline** (hairline): section rules, control borders, axis tracks. Miku turns this into deep teal #137a7f.
- **Ink** (ink): text, 2px section-opening rules, pressed and primary fills.
- **Muted Ink** (ink-muted): readouts, secondary lines, section labels.
- **Ghost** (ghost): large display only, at 3:1 on paper. The "/5" denominator, an idle "Free", log line numbers, workflow edges.
- **Status Bar Ink / Paper** (bar-ink, bar-paper, bar-red, bar-green): the top status bar is ink on paper turned over. In Dark it inverts to paper on ink, and in Miku it stays charcoal #1f2224.

### Named Rules
**The Live-Only Violet Rule.** Violet means "moving now" (or focus). A finished, idle or static element never takes it. It is never a fill bigger than a line or a figure.

**The Dot-Not-Fill Rule.** Red, amber and green colour a figure, a glyph, a 2px rule, an icon stroke or a 7px dot. They never fill a block. The one solid block on the page is the status bar.

**The Theme-Is-Tokens Rule.** Components read only the custom properties in `tokens.css`. A new surface that hard-codes a hex breaks Dark and Miku.

## Typography

**Display Font:** Recursive (variable 300 to 1000, self-hosted woff2, with system-ui)
**Body Font:** Recursive, sans axis
**Label/Mono Font:** Recursive with `'MONO' 1` (with ui-monospace)

**Character:** A single variable family whose two axes split the voices. Sans speaks to people and MONO speaks for the machine. Weight is a data channel more than a style.

### Hierarchy
- **Display** (wght 300 to 1000 from progress, clamp(112px, 12.5vw, 208px), 0.88): runner figures. The denominator is `<small>` at 0.42em, in ghost at wght 300. On phones it drops to 120px.
- **Glyph** (wght 300 to 1000 from duration, 64px, 1): the A/B/D run and deploy glyphs on Now.
- **Headline** (MONO, 620, clamp(30px, 3.2vw, 46px), 1.05): the commit sha of each pipeline stage.
- **Title** (650, 18px, 1.25): runner run titles. Detail and dialog titles use 750 at 19 to 20px.
- **Body** (400, 15px, 1.45): prose, nav, list rows (row titles at 620).
- **Readout** (MONO, 400, 12 to 12.5px, tabular): times, hashes, runner readouts, badges, table numbers.
- **Label** (MONO, 700, 12px, 0.12em, uppercase): section heads ("Latest runs and deploys", "Relays"), with a muted lowercase aside on the right. Table headers use 11.5px at 0.1em.

### Named Rules
**The Weight-Is-Data Rule.** A figure's `font-variation-settings: 'wght'` comes from `wght(f) = 300 + 700·f` (f clamped to 0 to 1): progress for runners, duration/1h for glyphs, usage for host and connection gauges. Do not set those weights decoratively.

**The MONO-For-Machines Rule.** Every sha, timestamp, duration, ETA and log line uses the MONO axis with tabular figures. Prose never does.

## Layout

A two-column shell: a sticky 208px rail (brand, live line, sections with one-line state badges, the attention cue, and the theme switch at its foot), then a main column with a sticky crumb bar (14px × 36px padding) above a single-column view (22px top padding, 36px sides, 18px gap). Runners sit in an auto-fit grid (min 340px, 36px gap). Figure rows (Docker, Host, Connection) use four equal columns split by inner hairlines, falling to two columns at 1100px and one at 520px. CI uses a 260 to 340px run list beside the detail, 32px gap. The pipeline is three equal stages on one baseline.

At 900px and below, the rail becomes a top bar with a horizontally scrolling section strip. The active mark moves to a 2px underline, and the theme switch moves to the page foot. Runners, the pipeline and the CI split stack to one column, and view padding drops to 16px. Rows are ruled at an 11px vertical rhythm.

## Elevation & Depth

Flat at rest. Depth comes from rule weight: a 2px ink (or status) top rule opens a section, 1px hairlines separate, and paper-shade divides within. Only floating layers (popover, menu, dialog, toast) take one shared soft shadow, `--shadow-2`, and they also carry a 1px ink border. Dark and Miku replace the lift with a 1px ring.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 14px 36px -10px rgb(14 14 14 / 0.28), 0 2px 6px rgb(14 14 14 / 0.08)`): popovers, menus, dialogs and the toast only.

### Named Rules
**The Rules-Not-Cards Rule.** Content in the page flow never sits in a bordered or shadowed box. A section is a top rule and its rows. The boxed exceptions are functional: the workflow graph, the log, inputs and controls.

## Shapes

Square everywhere: `--radius` and `--radius-sm` are 0. The only circles are 7px status dots (live, synced, status labels) and the round nodes on workflow edges. Line weights are 1px hairline, 2px for section openers, progress axes and the active-section mark (3px in the rail).

## Components

### Buttons
Square ink outlines that invert on hover.
- **Shape:** square (0).
- **Default:** transparent with a 1px ink border, 13.5px at wght 620, 7px × 13px. Small: 12.5px, 5px × 10px.
- **Hover / Focus:** fill inverts to ink on paper. Focus is a 2px violet outline offset 2px.
- **Primary:** ink fill, which inverts to an outline on hover. **Danger:** red outline that fills red on hover. **Disabled:** 40% opacity.
- **Icon button:** 30px square, muted, with a hairline border on hover.

### Segmented control
The theme switch and view toggles. A 1px hairline box with hairline separators between options. The pressed option fills ink at wght 650.

### Status labels and chips
- **Status label:** MONO uppercase 11.5px with a 7px dot in the state colour. Text and dot only, no fill.
- **Chip:** MONO 11px, 18px line, hairline border, muted.

### Inputs / Fields
- **Style:** MONO 13px, raised paper, 1px hairline, square.
- **Focus:** 2px violet outline. **Error:** red text in a 1px red-bordered box.

### Navigation
The rail: 15px muted items with a MONO badge line under each (state icon plus a few words). The current section is ink at wght 720, with a 3px mark at the left edge that is ink by default and Miku pink #e12885. On mobile it becomes a scrolling strip with a 2px underline mark.

### Status bar (signature)
The only solid block: ink ground and paper type (inverted in Dark), with a 15px wght-720 headline in bar-red or bar-green, a muted explanation line, and a MONO clock on the right.

### Runner figure (signature)
A 2px ink top rule, then the jobs-done figure in violet at weight = progress, the run title, a right-aligned MONO readout (runner, sha, author, elapsed of expected, ETA), and a 2px axis with a violet fill and a MONO caption naming the current job and its wght value. Idle runners read "Free" in ghost at wght 300.

### Glyph grid and proof (signature)
Finished runs as 64px A/B/D glyphs at weight = duration, red when failed, violet on hover. The proof block below them has a 2px red top rule, the failure named in red, and the last 16 log lines in MONO, with the failing lines red at wght 650.

## Do's and Don'ts

### Do:
- **Do** drive figure weight from data through `wght()` (300 to 1000) and show the wght value where the figure is the signature.
- **Do** open every section with a rule (2px ink, or 2px red/amber for a problem) and separate rows with hairlines.
- **Do** pair every status colour with an icon or dot and a word.
- **Do** set every machine value in Recursive MONO with tabular figures.
- **Do** keep state changes snapped (`steps(2)`, 90ms for weight) and gate them behind `prefers-reduced-motion: no-preference`.
- **Do** add new colours as tokens in all four themes, keeping text at 4.5:1 or better (ghost is reserved for large display at 3:1).

### Don't:
- **Don't** use violet for anything finished, idle or decorative.
- **Don't** fill a block with red, amber or green, or build a grid of equal coloured status tiles.
- **Don't** add border radius, cards or in-flow shadows. The float shadow is for overlays only.
- **Don't** introduce a second typeface or an icon font. Status marks are inline stroke SVGs at 16px.
- **Don't** ease state changes or animate layout. Weight snaps.
