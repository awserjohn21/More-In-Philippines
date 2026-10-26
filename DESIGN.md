# MoreInLaw - Online — Design Reference

## Why This Document Exists

This is the design foundation for MoreInLaw - Online. Every future UI feature should check this
document before making design decisions. The patterns, laws, and principles documented here
were confirmed directly from the code of two shipped features — the Lawyer Signup wizard and
the Rooms Loading interface — and represent the established standard for the rest of the app.
When a new pattern is established in a future feature, add it here.

---

## Design Stack

| Tool | Role |
|---|---|
| [Material UI (MUI) v9](https://mui.com) | Component library and design system foundation |
| [Laws of UX — Jon Yablonski](https://lawsofux.com) | Behavioral and cognitive principles that drive layout decisions |
| [Google Material Design 3](https://m3.material.io) | Visual language: elevation, motion, color, typography scale |

**Non-negotiable rules:**

- **Color:** MUI palette tokens only (`primary.main`, `success.main`, `error.main`,
  `text.secondary`, `grey.50`, `background.paper`, `divider`). No hardcoded hex values
  in new code. Hex values that exist in older components are technical debt to be
  migrated, not patterns to copy.
- **Spacing:** MUI spacing scale only (`p: 2`, `gap: 1.5`, `mb: 3`). No raw pixel values.
- **Typography:** MUI `Typography` component with named variants only. No raw HTML heading
  tags inside cards or form surfaces.

---

## Laws of UX Applied

### [Aesthetic-Usability Effect](https://lawsofux.com/aesthetic-usability-effect/)
*A design that looks calm and trustworthy gets more patience from the user before they give up.*

**Where it appears:** `faceVerification.tsx` — the circular camera frame has a `pulse`
keyframe animation (`box-shadow` ring, 2s infinite) during the ready state. The comment
in the code states explicitly: "pulsing frame signals trustworthy biometric process." No
warning color, no urgent icon — just a calm rhythmic pulse.

**Rule for future features:** Any step that requires the user to do something unfamiliar
(biometrics, document scan, identity check) must lead with a polished, calm visual before
asking for action. Do not open with an error state, a form, or an alert. Open with
something that looks ready and safe.

---

### [Von Restorff Effect](https://lawsofux.com/von-restorff-effect/)
*When one item is visually different from everything else, the user notices it first.*

**Where it appears:**
- `faceVerification.tsx` — MUI `Stepper` with `activeStep` prop makes the current
  liveness challenge visually distinct from completed and upcoming steps. Code comment:
  "Stepper makes active step visually distinct from completed/upcoming."
- `Home.tsx` — Active rooms display a pulsing green dot (`livePulse` keyframe, 1.8s
  infinite) while inactive rooms show a static gray dot. No text label is needed — the
  animation alone separates live from inactive.

**Rule for future features:** In any list or multi-step interface, the item that requires
the user's current attention must be visually distinct from all others. Use MUI `Stepper`
for sequential steps. Use a pulsing animation (not a static badge) for live or active
states in lists.

---

### [Doherty Threshold](https://lawsofux.com/doherty-threshold/)
*If the system responds within 400ms, the user feels in control. Slower than that, they feel the system is ignoring them.*

**Where it appears:**
- `faceVerification.tsx` — when a liveness challenge passes, a green "Got it!" badge
  (`bgcolor: "success.main"`) appears on the camera frame immediately. Code comment:
  "green 'Got it!' flash fires within 400ms of detection event."
- `Home.tsx` — card hover feedback fires at 180ms (`transition: 'transform 180ms ease,
  box-shadow 180ms ease'`). Room cards animate in at 260ms (`roomCardEnter` keyframe).

**Rule for future features:** Every user action — button click, form submit, file
selection, liveness pass — must produce a visible UI change within 400ms. Use `LinearProgress`
for operations that take longer. Use `Fade` or CSS transitions for state changes. Never
leave the user staring at a static screen after they act.

---

### [Tesler's Law](https://lawsofux.com/teslers-law/)
*Every system has irreducible complexity. The question is who absorbs it — the user or the system.*

**Where it appears:**
- `faceVerification.tsx` retry path: `handleReset()` resets only local challenge state.
  All Zustand stores survive. Code comment: "'Retry Capture' is one tap — zero form
  re-entry, zero re-screening."
- `faceVerification.tsx` failure path: code comment: "'Try Again' resets only local
  state — user absorbs zero complexity."
- `Home.tsx` loading state: three skeleton placeholder cards render immediately while
  rooms load. The user sees structure; the poll complexity is invisible.

**Rule for future features:** When a step fails or needs retry, reset only what failed.
Never ask the user to re-enter data they already submitted. Never navigate them backwards
in a multi-step flow unless the step they are returning to genuinely needs new input.
Skeletons and progress states exist to absorb system latency — always show one.

---

### [Law of Feedback](https://www.nngroup.com/articles/visibility-system-status/)
*The user must always know whether their action succeeded, is in progress, or failed.*

**Where it appears:**
- `faceVerification.tsx` — the failure screen uses `CancelIcon` with `color="error.main"`
  on the icon only. Body text stays neutral. Code comment: "failure card uses icon +
  neutral text, not red body copy."
- `affidavitScreening.tsx` — each of the 9 compliance fields shows `CheckCircleIcon` or
  `CancelIcon` per field. The user sees exactly which clause passed and which failed.
- `Home.tsx` — four explicit render branches: loading skeleton, error Alert with retry
  button, empty state message, loaded room cards. Every state the user can be in produces
  a distinct visible response.
- `affidavitGeneration.tsx`, `generateKey.tsx` — MUI `Alert` with `severity` prop
  (`success`, `error`, `warning`) used for inline feedback. No toast-style interruptions.

**Rule for future features:** Every async operation needs all three states: loading,
success, and error. Error states must use icon plus neutral text — never color the body
text red. Inline `Alert` is the standard feedback surface; do not add external toast
libraries. Pass/fail items in a checklist must use icons (`CheckCircleIcon`,
`CancelIcon`), not color alone.

---

### [Peak-End Rule](https://lawsofux.com/peak-end-rule/)
*People judge an experience by its most intense moment and its ending — not the average.*

**Where it appears:** `faceVerification.tsx` success screen — code comment: "most polished
screen — this is what the lawyer remembers." The success phase has the most visual detail
of any screen in the wizard: `Avatar` with a 4px `success.main` border, a glow ring
(`boxShadow: "0 0 0 6px rgba(46,125,50,0.15)"`), a large `CheckCircleIcon`, and a
full-width contained CTA button. No other screen in the wizard has a glow effect.

**Rule for future features:** The final screen of any multi-step flow — and any screen
that delivers a result the user was waiting for — must be the most visually complete and
celebratory screen in that flow. Invest the most detail here. The user's memory of the
feature is formed at this moment.

---

### [Zeigarnik Effect](https://lawsofux.com/zeigarnik-effect/)
*People remember unfinished tasks better than finished ones. Showing progress creates motivation to complete.*

**Where it appears:**
- `faceVerification.tsx` — MUI `LinearProgress variant="determinate" value={80}` shows
  the wizard position (step 4 of 5) throughout the face verification screen.
- `affidavitGeneration.tsx` — generation progress moves through four explicit stages
  (values: 18, 52, 79, 94) with stage labels: "Composing", "Placing ID", "Applying
  layout", "Finalizing."
- `generateKey.tsx` — key generation progress moves through five stages (values: 20, 50,
  78, 88, 100) with labels: "Generating your keys…", "Creating your account…",
  "Publishing your profile…", "Almost done…"
- `Home.tsx` — a progress bar sweeps across the error card every 5 seconds, matching the
  background polling interval. Code comment: "sweeps left-to-right every 5 s, matching
  the background poll interval."

**Rule for future features:** Every multi-step flow must show `LinearProgress
variant="determinate"` with a value that advances through named stages. Named stages are
required for operations longer than 2 seconds. A static spinner without stage labels is
not acceptable for operations with known steps.

---

### [Fitts's Law](https://lawsofux.com/fittss-law/)
*The time to reach a target depends on its size and distance. Make primary actions large and close.*

**Where it appears:** Primary CTA buttons across all five wizard steps use `fullWidth`
and `size="large"`. This is consistent in `credsVerification.tsx`, `affidavitGeneration.tsx`,
`faceVerification.tsx`, and `generateKey.tsx`. The button spans the full card width and
sits immediately below the content the user just interacted with.

**Rule for future features:** The single primary action on any card or wizard step must
be `fullWidth` and `size="large"`. Secondary actions (Back, Cancel) may be smaller or
outlined but must never be the same visual weight as the primary action. Never place the
primary CTA far from the content it acts on.

---

### [Hick's Law](https://lawsofux.com/hicks-law/)
*The more choices presented, the longer it takes to decide. Fewer choices per screen means faster decisions.*

**Where it appears:** Each wizard step exposes exactly one primary action. `credsVerification.tsx`
has one "I'm ready" button. `faceVerification.tsx` ready phase has one "I'm Ready" button.
`generateKey.tsx` has one "Generate Keys" button. The `signup.tsx` orchestrator ensures
the user never sees two wizard steps simultaneously.

**Rule for future features:** Each screen or card in a flow may have one primary action.
If a screen genuinely requires two choices (e.g., "Download" and "Print"), they must be
visually differentiated by variant (`contained` vs `outlined`) so one is clearly primary
and one is secondary. Never present three or more equally weighted actions on the same screen.

---

## Material Design Principles Applied

### [Elevation and Shadow](https://m3.material.io/styles/elevation/overview)
Cards and focused surfaces use subtle ambient shadows to signal that they are elevated above
the page background. Confirmed values:
- Standard card: `boxShadow: "0 2px 12px rgba(0,0,0,0.06)"` — barely visible, just enough
  to lift the card off `grey.50`
- Room card on hover: `boxShadow: '0 12px 24px rgba(15,23,42,0.10)'` + `translateY(-3px)`
  — elevation increases on hover to confirm interactivity
- Success avatar glow: `boxShadow: "0 0 0 6px rgba(46,125,50,0.15)"` — used as a colored
  ring to celebrate a result, not standard elevation

**Rule:** Use low-opacity shadows for ambient card lift. Increase shadow on hover to
confirm a surface is interactive. Reserve colored glows (`success`, `error` tinted) for
result states only.

---

### [Motion and Transition](https://m3.material.io/styles/motion/overview)
All animations confirmed from code have a specific behavioral purpose. None are decorative.

| Animation | Duration | Purpose | File |
|---|---|---|---|
| `pulse` | 2s infinite | Signals system readiness during biometric step | faceVerification.tsx |
| `float` | implied by keyframe | Signals active generation (document icon bobs) | affidavitGeneration.tsx |
| `roomCardEnter` | 260ms | Cards materialize when data loads — reduces jarring appearance | Home.tsx |
| `livePulse` | 1.8s infinite | Distinguishes live rooms from inactive without a text label | Home.tsx |
| `roomSkeletonSweep` | 1300ms | Shimmer on skeleton cards signals background network activity | Home.css |
| `Fade` | 200–300ms | Phase transitions within wizard steps | affidavitGeneration, faceVerification |
| Hover transition | 180ms | Confirms card interactivity on pointer devices | Home.tsx |

**`prefers-reduced-motion` is required.** `Home.tsx` CSS disables `roomCardEnter`,
`livePulse`, and `roomSkeletonSweep` for users who have requested reduced motion. All new
animations must include a `prefers-reduced-motion: reduce` override that either removes
the animation or replaces it with an instant state change.

---

### [Typography Scale](https://m3.material.io/styles/typography/overview)
Confirmed MUI `Typography` variant usage across both features:

| Content Type | Variant | Additional sx |
|---|---|---|
| Screen or card title | `h5` | `fontWeight: 600` or `fontWeight: 700` |
| Card section heading | `subtitle2` | Default weight |
| Feature card title | `h6` | `fontWeight: 700` |
| Primary body text | `body2` | Default color |
| Supporting / secondary text | `body2` | `color="text.secondary"` |
| Single emphasized value | `body1` | `fontWeight: 500` or `600` |
| System-generated key display | `body2` | `fontFamily: "monospace"`, `fontSize: "0.78rem"` |
| Section label / field label | `caption` | `color="text.secondary"`, `fontWeight: 600`, `textTransform: "uppercase"`, `letterSpacing: 0.5` |
| Host name in room card | `subtitle1` | `fontWeight: 700` |
| Room meta (ID, count) | `caption` | `color="text.secondary"` |

**Rule:** Match this table when adding new content. Do not use `h1`, `h2`, `h3`, or `h4`
inside cards — those are page-level variants, not card-level. The uppercase caption pattern
(`caption` + `fontWeight: 600` + `textTransform: "uppercase"` + `letterSpacing: 0.5`) is
the standard field label style and must be applied consistently.

---

### [Responsive Behavior](https://m3.material.io/foundations/layout/understanding-layout/overview)
Both features use MUI spacing breakpoints for padding:

```
p: { xs: 3, sm: 4 }    — standard card padding
p: { xs: 2, sm: 4 }    — compact card (affidavitScreening)
```

Cards are constrained by `maxWidth` on large screens (`maxWidth: 480`, `maxWidth: 600`)
and go full-width on small screens. Room cards use a Bootstrap grid of 1/2/3 columns
(`xs=12`, `md=6`, `lg=4`).

**Rule:** All new cards and focused-task surfaces must use `p: { xs: 3, sm: 4 }` as the
default padding. Apply `maxWidth` to prevent cards from stretching uncomfortably on large
screens. Never use fixed pixel widths.

---

## Design Patterns and Standards

| Pattern | Where Used | Rule for Future Features |
|---|---|---|
| Full-width `size="large"` primary CTA | All 5 wizard steps | Every wizard step and focused-task card must have one and only one fullWidth large primary button |
| `LinearProgress variant="determinate"` with named stages | affidavitGeneration, generateKey, affidavitScreening, faceVerification | Required for all multi-step async operations. Show a label with each stage. Never use indeterminate spinner alone for operations with known steps |
| MUI `Stepper` for sub-step progress | faceVerification | Use when a single screen contains 2–4 sequential sub-steps the user must complete in order |
| Phase-based state machine per component | All signup steps, Home.tsx | All complex screens manage state as a local phase enum. No routing between phases. The orchestrator (`signup.tsx`) routes between steps — the step component manages its own internal phases |
| MUI `Card` as focused-task surface | faceVerification, affidavitScreening | Use Card (variant="outlined" or with subtle boxShadow) as the container for any screen with a single primary task |
| Skeleton placeholder (3 cards) matching real card layout | Home.tsx | When loading a list, show the same number of skeleton cards as the expected result. Match card shape exactly |
| 4-branch state machine for data screens | Home.tsx | Every screen that fetches data must handle all four states: loading, error, empty, loaded. None are optional |
| Pulsing keyframe for live/ready/active states | faceVerification (`pulse`), Home.tsx (`livePulse`) | Use a pulsing box-shadow ring to signal "live" or "ready." Pulse at 1.8–2s infinite. Disable under `prefers-reduced-motion` |
| Circular frame (`borderRadius: "50%"`) for biometric context | faceVerification camera and avatar | Any screen involving face capture, liveness detection, or identity verification must use a circular frame to signal the biometric context |
| Read-only monospace `TextField` for system-generated values | generateKey (npub, nsec) | Keys, hashes, and other system-generated strings go in `TextField` with `readOnly`, `fontFamily: "monospace"`, and a copy `IconButton` adjacent to the field |
| MUI `Alert` (severity-colored) for inline feedback | affidavitGeneration, affidavitScreening, generateKey | Use MUI Alert for all inline feedback. Do not add external toast libraries. Alert severity must match: `error` for failures, `success` for completions, `warning` for partial states, `info` for neutral notices |
| Compliance checklist with icon per field | affidavitScreening | When displaying AI or system analysis results with multiple pass/fail fields, use MUI `List` + `ListItem` + `ListItemIcon` with `CheckCircleIcon` or `CancelIcon` per field |
| Left-border accent on card to signal state | Home.tsx room cards | A 4px left border in an active-state color is an acceptable secondary signal of card state (active vs inactive). Use a MUI color token, not a hardcoded hex |
| CTA button variant changes by state | Home.tsx (Join=contained, Full=outlined) | When a button action changes based on state (joinable vs full, enabled vs disabled), change the variant (`contained` → `outlined`) rather than only disabling. Disabled buttons do not explain why |

---

## Color and Feedback Standards

All severity colors must use MUI palette tokens. The table below maps UI states to the
confirmed token usage in both features.

| State | MUI Token | Component | Confirmed In |
|---|---|---|---|
| Pass / success / complete | `success.main` | `CheckCircleIcon` color, `Alert severity="success"`, `Avatar` border, CTA `bgcolor` on success screen | faceVerification, affidavitScreening, generateKey |
| Fail / error | `error.main` | `CancelIcon` color, `Alert severity="error"` | faceVerification, affidavitScreening |
| Warning / partial | `warning` (Alert severity) | `Alert severity="warning"` | generateKey, affidavitScreening |
| In progress / neutral | `primary.main` | `LinearProgress color="primary"`, step number circles, bullet points | affidavitGeneration, faceVerification |
| Live / active (list) | `success.main` (or pulsing green) | `livePulse` animation dot | Home.tsx |
| Inactive / disabled | `text.disabled` or `grey.*` | Placeholder icons, inactive dots | faceVerification, Home.tsx |
| Informational notice | `info` (Alert severity) | `Alert severity="info"` | affidavitScreening |

**Mandatory rule:** Do not use raw hex values for any of these states in new code. If an
existing component uses `'#16a34a'` for success green, migrate it to `success.main` when
that component is next touched. Custom colors (colors outside the MUI palette) require a
documented reason and explicit team agreement before use.

---

## Typography Standards

### Fonts

Two fonts are loaded via Google Fonts (`index.html`) and configured in the MUI theme (`main.tsx`):

| Font | Classification | Weights Loaded | Applied To |
|---|---|---|---|
| **Inter** | Sans-serif | 400, 500, 600, 700 | Default body font — all text except `h1`–`h6` headings |
| **Playfair Display** | Serif | 600, 700 | Heading variants `h1` through `h6` only |

```
Inter — body, labels, buttons, captions, monospace keys
Playfair Display — h1, h2, h3, h4, h5, h6
```

In the lawyer signup wizard, card titles (`variant="h5"`) render in Playfair Display.
All body text, labels, captions, and buttons render in Inter.

**Rule:** Do not introduce additional fonts. The Inter + Playfair Display pairing is the
established typographic identity of MoreInLaw - Online — Inter for clarity, Playfair Display
for legal authority. Any exception requires explicit team approval.

### Variant Reference

| Content Type | Variant | Notes |
|---|---|---|
| Screen or card title | `h5` | `fontWeight: 600` minimum |
| Card section heading | `subtitle2` | Default weight, no uppercase |
| Feature card heading in grid | `h6` | `fontWeight: 700` |
| Primary body text | `body2` | Standard weight |
| Secondary / supporting text | `body2` | `color="text.secondary"` |
| Section label / field label | `caption` | `fontWeight: 600`, `textTransform: "uppercase"`, `letterSpacing: 0.5`, `color="text.secondary"` |
| System-generated string (key, hash) | `body2` | Inside read-only TextField: `fontFamily: "monospace"`, `fontSize: "0.78rem"` |
| Room or item host name | `subtitle1` | `fontWeight: 700` |
| Meta / secondary item info | `caption` | `color="text.secondary"` |
| Status label in chip | `caption` (Chip default) | Chip `size="small"` |

**Rule:** Do not use variants outside this table without a documented reason. `h1`–`h4`
are reserved for page-level headings outside cards. `body1` may be used for a single
emphasized value inside a card (e.g. a generated key label) with `fontWeight: 500`.

---

## How to Use This Document

Before building any new UI feature in MoreInLaw - Online, work through this checklist:

- [ ] **Check Laws of UX** — which laws apply to this feature? Does it involve waiting
      (Zeigarnik, Doherty), multiple choices (Hick's), a result the user cares about
      (Peak-End), or a list (Von Restorff)?
- [ ] **Check Design Patterns table** — does a matching pattern already exist? If yes,
      use it. If the new feature needs a pattern that is not here, document it here when
      done.
- [ ] **Use MUI color tokens only** — no hardcoded hex values. Check the Color Standards
      table above.
- [ ] **Use MUI spacing scale only** — no raw pixel values. Use `p`, `m`, `gap`, `px`,
      `py` with numeric MUI units.
- [ ] **Match Typography standards** — check the Typography Standards table for this
      content type before choosing a variant.
- [ ] **Apply Peak-End Rule** — design the final screen or result state first. It must be
      the most visually complete screen in the feature.
- [ ] **Apply Doherty Threshold** — every user action must produce a visible UI change
      within 400ms. If the operation takes longer, show a named-stage `LinearProgress`.
- [ ] **Handle all four data states** — loading, error, empty, loaded. None are optional.
- [ ] **Add `prefers-reduced-motion` override** for every new CSS animation.

---

## Features This Document Is Based On

All patterns, laws, and principles in this document were confirmed from the following
component files. Read these files to see the patterns in production code.

**Lawyer Signup Wizard**
- `webrtc/src/components/Admin/Auth/signup/signup.tsx` — orchestrator, step routing
- `webrtc/src/components/Admin/Auth/signup/credsVerification.tsx` — step 1: requirements checklist
- `webrtc/src/components/Admin/Auth/signup/affidavitGeneration.tsx` — step 2: PDF generation and upload
- `webrtc/src/components/Admin/Auth/signup/affidavitScreening.tsx` — step 3: AI compliance results
- `webrtc/src/components/Admin/Auth/signup/faceVerification.tsx` — step 4: liveness detection (most annotated file — read this first)
- `webrtc/src/components/Admin/Auth/signup/generateKey.tsx` — step 5: Nostr key generation

**Rooms Loading**
- `webrtc/src/components/Client/Home.tsx` — room list with 4-state render and animations
- `webrtc/src/App.css` — animation keyframes and `prefers-reduced-motion` overrides
