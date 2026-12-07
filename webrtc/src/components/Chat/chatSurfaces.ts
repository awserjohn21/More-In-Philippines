// The background shades of the client and lawyer Messages pages: the conversation list, the open
// row, the chat, the other person's bubbles and the message box. This runs when the user opens
// Messages or Chat. If parts of the page run together, the open conversation is hard to spot, or
// a line or seam shows between the list and the chat, the shades decided here are the cause.
import { lighten, type Theme } from "@mui/material/styles";

export interface ChatSurfaces {
  sidebar: string;
  selected: string;
  hover: string;
  thread: string;
  theirBubble: string;
  field: string;
  headerShadow: string;
}

/**
 * Parts are told apart by tone and one header shadow, never a divider line. Dark mode keeps every
 * shade in the teal-black family: a neutral grey sidebar beside the teal chat read as a seam.
 */
export function chatSurfaces(theme: Theme): ChatSurfaces {
  const { default: ground, paper } = theme.palette.background;
  if (theme.palette.mode === "dark") {
    return {
      sidebar: lighten(ground, 0.02),
      selected: lighten(paper, 0.02),
      hover: lighten(ground, 0.05),
      thread: paper,
      theirBubble: lighten(paper, 0.08),
      field: lighten(paper, 0.04),
      headerShadow: "0 2px 8px rgba(0,0,0,0.22)",
    };
  }
  return {
    sidebar: lighten(ground, 0.5),
    selected: ground,
    hover: lighten(ground, 0.25),
    thread: paper,
    // A warm grey, not a parchment wash: the user picked these from the design, and parchment
    // bubbles on white read as one more coloured panel.
    theirBubble: "#EFEBE7",
    field: "#F1EEEB",
    headerShadow: "0 1px 8px rgba(16,45,55,0.08)",
  };
}

/** The message box as one borderless pill; the focus ring stands in for the outline it drops. */
export function composerFieldSx(field: string) {
  return {
    "& .MuiOutlinedInput-root": {
      borderRadius: "21px",
      bgcolor: field,
      "& fieldset": { border: "none" },
      "&.Mui-focused": { outline: "2px solid", outlineColor: "primary.main" },
    },
  };
}
