//! The organization's colours for a light screen and a dark one, worked out from the Host's three colours.
//! A Host sets one palette, so the same colours go over a light and a dark base. This runs on every
//! branding read. If text is unreadable in one mode only, the problem is here.
//!
//! The app's organization screens and the pages embedded in it read the result, which keeps the two
//! drawn in the same colours. The accent, sidebar and highlight are laid over each base as the web
//! app's `applyBranding` does.

use serde::{Deserialize, Serialize};

use super::brand_icon::{luminance, palette_colour, parse_hex, BrandColors, ThemeMode};

/// One mode's colours, every value a `#rrggbb` or an `rgba(...)` the page can use as written.
/// `surface` is the page ground and `card` the panel on it; the `on_*` colours are the ink on the
/// accent and on the bar.
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrgPalette {
    pub surface: String,
    pub card: String,
    pub border: String,
    pub text: String,
    pub muted: String,
    pub disabled: String,
    pub accent: String,
    pub on_accent: String,
    pub bar: String,
    pub on_bar: String,
    pub highlight: String,
    pub mark_ink: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrgPalettes {
    pub light: OrgPalette,
    pub dark: OrgPalette,
}

/// What a Host does not control. The grounds are the web theme's (`webrtc/src/theme.ts`, light
/// and dark `background`, `text` and `divider`); a change there belongs here too.
struct Base {
    surface: &'static str,
    card: &'static str,
    border: &'static str,
    text: &'static str,
    muted: &'static str,
    disabled: &'static str,
    mark_ink: &'static str,
}

const LIGHT: Base = Base {
    surface: "#f6eee8",
    card: "#fffcf8",
    border: "rgba(16,45,55,0.08)",
    text: "#2a211c",
    muted: "#6b584c",
    disabled: "#c4b5aa",
    mark_ink: "#102d37",
};

const DARK: Base = Base {
    surface: "#12181b",
    card: "#1b2328",
    border: "rgba(255,255,255,0.08)",
    text: "#f2ece4",
    muted: "#a9b7bc",
    disabled: "#4a5a60",
    mark_ink: "#f1e9d2",
};

fn hex([r, g, b]: [u8; 3]) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn contrast(a: [u8; 3], b: [u8; 3]) -> f64 {
    let (la, lb) = (luminance(a), luminance(b));
    let (hi, lo) = if la > lb { (la, lb) } else { (lb, la) };
    (hi + 0.05) / (lo + 0.05)
}

/// Black or white, whichever reads better on the colour.
fn on_colour(c: [u8; 3]) -> &'static str {
    if luminance(c) > 0.4 {
        "#1a1410"
    } else {
        "#ffffff"
    }
}

fn build(mode: ThemeMode, colors: &BrandColors) -> OrgPalette {
    let base = if mode == ThemeMode::Dark {
        &DARK
    } else {
        &LIGHT
    };
    let none = BrandColors {
        accent: None,
        sidebar: None,
        highlight: None,
    };
    let card = parse_hex(base.card).unwrap_or([255, 255, 255]);
    // A Host picked their colours against a light page, so on the dark ground a dark brown would
    // vanish as text or an outline: below 3:1 the built-in colour is used instead.
    let pick = |token: &str| {
        let chosen = palette_colour(token, colors, mode);
        if mode == ThemeMode::Dark && contrast(chosen, card) < 3.0 {
            palette_colour(token, &none, mode)
        } else {
            chosen
        }
    };
    let accent = pick("accent");
    let highlight = pick("highlight");
    let bar = palette_colour("sidebar", colors, mode);
    OrgPalette {
        surface: base.surface.into(),
        card: base.card.into(),
        border: base.border.into(),
        text: base.text.into(),
        muted: base.muted.into(),
        disabled: base.disabled.into(),
        accent: hex(accent),
        on_accent: on_colour(accent).into(),
        bar: hex(bar),
        on_bar: on_colour(bar).into(),
        highlight: hex(highlight),
        mark_ink: base.mark_ink.into(),
    }
}

/// Both palettes for the stored colours; `None` is the built-in colour.
pub fn palettes(
    accent: Option<&str>,
    sidebar: Option<&str>,
    highlight: Option<&str>,
) -> OrgPalettes {
    let colors = BrandColors {
        accent,
        sidebar,
        highlight,
    };
    OrgPalettes {
        light: build(ThemeMode::Light, &colors),
        dark: build(ThemeMode::Dark, &colors),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn palettes_use_defaults_when_unset() {
        let p = palettes(None, None, None);
        assert_eq!(p.light.accent, "#8c5c46");
        assert_eq!(p.dark.accent, "#f1e9d2");
        assert_eq!(p.light.bar, "#102d37");
        assert_eq!(p.dark.bar, "#0a181d");
    }

    #[test]
    fn dark_drops_low_contrast_accent() {
        // A dark brown is fine on a light card and unreadable on a dark one.
        let p = palettes(Some("#7a5540"), None, None);
        assert_eq!(p.light.accent, "#7a5540");
        assert_eq!(p.dark.accent, "#f1e9d2");
    }

    #[test]
    fn light_keeps_host_accent() {
        let p = palettes(Some("#2e6b5a"), Some("#0e1f57"), Some("#8a6414"));
        assert_eq!(p.light.accent, "#2e6b5a");
        assert_eq!(p.light.bar, "#0e1f57");
        assert_eq!(p.light.highlight, "#8a6414");
        assert_eq!(p.dark.bar, "#0e1f57");
    }

    #[test]
    fn on_accent_is_readable() {
        let dark_accent = palettes(Some("#102d37"), None, None);
        assert_eq!(dark_accent.light.on_accent, "#ffffff");
        let pale_bar = palettes(None, Some("#f1e9d2"), None);
        assert_eq!(pale_bar.light.on_bar, "#1a1410");
    }
}
