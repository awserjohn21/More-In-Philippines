---
version: 1
slug: "web-src"
primary_target: "web/src"
related_targets: []
---

# Surface: deploy monitor (whole app, web/src)

Mode: Operate. Visitors: maintainers glancing at what is running now; developers drilling from a red state to the failing step's log.

## Direction contract

THESIS: Progress is typography. The monitor shows what is running now as enormous live figures whose variable weight IS the progress (hairline at start, black when done), refusing the category's grid of equal status tiles and coloured pills.

OWN-WORLD: Flat paper white #F2F3F0 (dark: ink #0E0E0E ground, paper type), ink #0E0E0E, one foundry violet #3D2BFF for live progress only; red #E5322D failed, green #1E8A4C passed, amber #C98A00 degraded, never as fills larger than a dot or a figure. One family, Recursive: sans for prose, MONO axis for every hash, time and readout. Hairline rules, no cards, no shadows, no radius.

STORY: The visitor sees in one look what is on the runners, how far along, and when it ends; a held deploy reads as one black bar naming the cause; one click reaches the failing step with its proving log line.

FIRST VIEWPORT: 200px text rail (sections with state dots, theme at foot). Top: black held/status bar left, live clock right. Then two runner columns: figure jobs-done/total at 220px, weight = progress, run title, mono readout (runner, sha, author, elapsed, ETA), violet axis line with job name and wght value. Below: Today glyph grid (A Online, B Offline, D deploy; weight = duration; red = failed), then proving log line.

FORM: challenger variable-font-specimen, bolder register round 3 (lead by deal order); seed:34c4dc43b3548c6a.

SIGNATURE: weight = progress on runner figures; weight = duration on finished-run glyphs. State changes snap (no easing). Raises: every failure paired with the log line that proves it; pipeline stages at one fixed scale on one baseline; on a phone the current run owns the screen.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
