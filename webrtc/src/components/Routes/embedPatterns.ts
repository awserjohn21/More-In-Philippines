// The shapes the pages inside the MoreInLaw app share with the phone app, so the two cannot be told
// apart: a page title, grey section headings over hairline rows, borderless item cards, outline
// pills and filter pills. This runs on every app page; if one looks boxed, outlined or unlike the
// phone app, it is not using these.

import type { Theme } from "@mui/material/styles";
import type { SystemStyleObject } from "@mui/system";

type Sx = SystemStyleObject<Theme>;

const SERIF = '"Cormorant Garamond", Georgia, serif';

/** The 30px serif page title under the organization header. */
export const embedTitleSx: Sx = {
  m: 0, fontFamily: SERIF, fontWeight: 600, fontSize: 30, lineHeight: 1.1, overflowWrap: "anywhere",
};

/** A grey line under the title, or the line of counts that replaced the boxed tiles. */
export const embedSubSx: Sx = { m: 0, mt: 0.75, fontSize: 14, color: "text.secondary" };

/** The phone app's section heading: 13px, 600, grey. Margin above, none below the rows. */
export const embedSectionSx: Sx = {
  m: 0, mt: 3, mb: 0.5, fontFamily: "inherit", fontSize: 13, fontWeight: 600, lineHeight: 1.45, letterSpacing: 0,
  textTransform: "none", color: "text.secondary",
};

/** Rows separated by hairlines, no box round them. */
export const embedRowsSx: Sx = {
  "& > * + *": { borderTop: 1, borderColor: "divider" },
};

/** One row: at least 56px, content centred. */
export const embedRowSx: Sx = {
  display: "flex", alignItems: "center", gap: 1.5, minHeight: 56, py: 1, width: "100%", textAlign: "left",
};

/** The 32px round medallion an icon or initials sits in at the start of a row. */
export const embedMedallionSx: (t: Theme) => Sx = (t) => ({
  width: 32, height: 32, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center",
  bgcolor: `color-mix(in srgb, ${t.palette.primary.main} 8%, transparent)`, color: "primary.main",
  fontSize: 13, fontWeight: 600,
});

/** One of a set, tapped as a whole: filled, 18px corners, no line. */
export const embedCardSx: Sx = { bgcolor: "background.paper", borderRadius: "18px", p: 2, border: 0 };

/** Empty state: centred grey text, no box. */
export const embedEmptySx: Sx = { textAlign: "center", color: "text.secondary", fontSize: 14, py: 3.5 };

/** A status pill: hairline, no fill, the meaning in the text colour (a palette path or colour). */
export function embedPillSx(color = "text.secondary"): Sx {
  return {
    flexShrink: 0, display: "inline-flex", alignItems: "center", height: 28, px: 1.5, borderRadius: 999,
    border: 1, borderColor: "divider", fontSize: 12, color, whiteSpace: "nowrap",
  };
}

/** A filter or view pill: 44px tall, filled parchment when chosen. */
export function embedFilterSx(on: boolean): Sx {
  return {
    flex: "none", minHeight: 44, px: 2, borderRadius: 999, textTransform: "none", fontWeight: 500, fontSize: 14,
    whiteSpace: "nowrap", border: 1,
    ...(on
      ? { bgcolor: "primary.main", color: "primary.contrastText", borderColor: "primary.main", "&:hover": { bgcolor: "primary.main" } }
      : { bgcolor: "transparent", color: "text.primary", borderColor: "divider" }),
  };
}
