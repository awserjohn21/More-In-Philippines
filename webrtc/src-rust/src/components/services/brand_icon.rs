//! Draws the organization's icon as a normal PNG: the Host's icon on a brand-colour tile, in the
//! colour the Host chose for it, or white or black by contrast when they chose none. Other apps
//! and relays that show the organization's picture cannot recolour anything, so they get this
//! finished image, and a missing or wrongly coloured logo there points here.
//!
//! This runs when a relay client or the MoreInLaw mobile app fetches the logo, or a stamped
//! document draws it, and the Host has saved the logo as an icon.

use image::{imageops, ImageFormat, Rgba, RgbaImage};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThemeMode {
    Light,
    Dark,
}

/// The Host's palette as stored; `None` means the built-in colour for the theme.
pub struct BrandColors<'a> {
    pub accent: Option<&'a str>,
    pub sidebar: Option<&'a str>,
    pub highlight: Option<&'a str>,
}

/// A palette token as a colour. Anything unrecognised is the accent, the same default the
/// migrations document.
pub(crate) fn palette_colour(token: &str, colors: &BrandColors, mode: ThemeMode) -> [u8; 3] {
    let (stored, built_in) = match token {
        "black" => return [0, 0, 0],
        "white" => return [255, 255, 255],
        "sidebar" => (colors.sidebar, [[0x10, 0x2d, 0x37], [0x0a, 0x18, 0x1d]]),
        "highlight" => (colors.highlight, [[0xa9, 0x75, 0x2a], [0xc9, 0xa2, 0x4a]]),
        _ => (colors.accent, [[0x8c, 0x5c, 0x46], [0xf1, 0xe9, 0xd2]]),
    };
    stored.and_then(parse_hex).unwrap_or(match mode {
        ThemeMode::Light => built_in[0],
        ThemeMode::Dark => built_in[1],
    })
}

/// Which brand colour the tile uses. `None` is `accent`.
pub fn resolve_icon_bg(token: Option<&str>, colors: &BrandColors, mode: ThemeMode) -> [u8; 3] {
    palette_colour(token.unwrap_or("accent"), colors, mode)
}

/// The outside logo's tile colour. A `_dark` token is the dark-mode shade of that palette colour;
/// everything else, and no choice, is the light-mode one. A colour the Host set is the same in both.
pub fn resolve_tile_bg(token: Option<&str>, colors: &BrandColors) -> [u8; 3] {
    match token.and_then(|t| t.strip_suffix("_dark")) {
        Some(base) => resolve_icon_bg(Some(base), colors, ThemeMode::Dark),
        None => resolve_icon_bg(token, colors, ThemeMode::Light),
    }
}

/// The icon's colour. `None`, `auto` and any value the app does not know are white or black by
/// contrast with the tile, so an unrecognised stored value can never blank the icon.
pub fn resolve_icon_ink(
    token: Option<&str>,
    bg: [u8; 3],
    colors: &BrandColors,
    mode: ThemeMode,
) -> [u8; 3] {
    match token {
        Some(t @ ("accent" | "sidebar" | "highlight" | "black" | "white")) => {
            palette_colour(t, colors, mode)
        }
        _ => ink_for(bg),
    }
}

/// Which icon colour the outside logo is drawn in: the Host's light-surface or dark-surface one.
/// No choice is the dark-surface colour, which is usually white and so reads on the default tile.
pub fn tile_ink_token<'a>(
    choice: Option<&str>,
    ink_light: Option<&'a str>,
    ink_dark: Option<&'a str>,
) -> Option<&'a str> {
    if choice == Some("light") {
        ink_light
    } else {
        ink_dark
    }
}

pub(crate) fn parse_hex(raw: &str) -> Option<[u8; 3]> {
    let hex = raw.strip_prefix('#')?;
    if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?])
}

pub(crate) fn luminance([r, g, b]: [u8; 3]) -> f64 {
    let lin = |c: u8| {
        let c = c as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/// White or black, whichever has the higher WCAG contrast ratio against `bg`. A tie goes to
/// white. The browser applies the same rule (`iconInk` in `brandIcon.ts`), so a tile looks the
/// same in the app and on a relay.
pub fn ink_for(bg: [u8; 3]) -> [u8; 3] {
    let l = luminance(bg);
    let against_white = 1.05 / (l + 0.05);
    let against_black = (l + 0.05) / 0.05;
    if against_black > against_white {
        [0, 0, 0]
    } else {
        [255, 255, 255]
    }
}

/// What to show or serve for the Host's logo. An image is returned as uploaded. An icon is a
/// shape on a clear canvas, which anything that cannot recolour it would show as nothing, so it
/// comes back already drawn on its tile, in the Host's colours for `mode`. If it will not render,
/// the stored bytes are returned: a logo that is hard to see beats a missing one.
pub fn display_logo(
    kind: &str,
    mime: String,
    bytes: Vec<u8>,
    bg_token: Option<&str>,
    ink_token: Option<&str>,
    colors: &BrandColors,
    mode: ThemeMode,
) -> (String, Vec<u8>) {
    if kind != "icon" {
        return (mime, bytes);
    }
    let bg = resolve_tile_bg(bg_token, colors);
    let ink = resolve_icon_ink(ink_token, bg, colors, mode);
    match render_icon_png(&bytes, bg, ink, 512) {
        Ok(png) => ("image/png".to_string(), png),
        Err(e) => {
            tracing::error!(error = %e, "[BRAND_ICON] icon render failed; using the stored logo");
            (mime, bytes)
        }
    }
}

/// Share of the tile the icon may fill, so it keeps a margin and survives a circular crop.
const ICON_SHARE_PERCENT: u32 = 64;

/// `icon_png` recoloured to `ink`, centred on a `size` square filled with `bg`. Only the icon's
/// alpha is used: its own colours are ignored, which is what recolouring means.
pub fn render_icon_png(
    icon_png: &[u8],
    bg: [u8; 3],
    ink: [u8; 3],
    size: u32,
) -> Result<Vec<u8>, String> {
    let icon = image::load_from_memory(icon_png)
        .map_err(|e| format!("the icon could not be read: {e}"))?;
    let fit = (size * ICON_SHARE_PERCENT / 100).max(1);
    let icon = icon
        .resize(fit, fit, imageops::FilterType::Lanczos3)
        .to_rgba8();

    let mut tile = RgbaImage::from_pixel(size, size, Rgba([bg[0], bg[1], bg[2], 255]));
    let (left, top) = ((size - icon.width()) / 2, (size - icon.height()) / 2);
    for (x, y, px) in icon.enumerate_pixels() {
        let a = px.0[3] as u32;
        let mix = |b: u8, i: u8| ((b as u32 * (255 - a) + i as u32 * a + 127) / 255) as u8;
        tile.put_pixel(
            left + x,
            top + y,
            Rgba([
                mix(bg[0], ink[0]),
                mix(bg[1], ink[1]),
                mix(bg[2], ink[2]),
                255,
            ]),
        );
    }

    let mut out = Vec::new();
    tile.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::Png)
        .map_err(|e| format!("the icon could not be encoded: {e}"))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: BrandColors = BrandColors {
        accent: None,
        sidebar: None,
        highlight: None,
    };

    fn png(img: &RgbaImage) -> Vec<u8> {
        let mut out = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut out), ImageFormat::Png)
            .unwrap();
        out
    }

    /// An icon that is a solid square of `rgb` in the middle of a clear canvas.
    fn square_icon(rgb: [u8; 3]) -> Vec<u8> {
        png(&RgbaImage::from_fn(100, 100, |x, y| {
            if (25..75).contains(&x) && (25..75).contains(&y) {
                Rgba([rgb[0], rgb[1], rgb[2], 255])
            } else {
                Rgba([0, 0, 0, 0])
            }
        }))
    }

    fn pixel(png_bytes: &[u8], x: u32, y: u32) -> [u8; 3] {
        let p = image::load_from_memory(png_bytes).unwrap().to_rgba8();
        let px = p.get_pixel(x, y).0;
        [px[0], px[1], px[2]]
    }

    #[test]
    fn ink_is_white_on_dark_and_black_on_light() {
        assert_eq!(ink_for([0x00, 0x00, 0x00]), [255, 255, 255]);
        assert_eq!(ink_for([0xff, 0xff, 0xff]), [0, 0, 0]);
        assert_eq!(ink_for([0x1f, 0x6f, 0x78]), [255, 255, 255]);
        assert_eq!(ink_for([0xf1, 0xe9, 0xd2]), [0, 0, 0]);
    }

    #[test]
    fn a_missing_token_is_accent_and_unset_colours_use_the_theme_default() {
        let teal = BrandColors {
            accent: Some("#1f6f78"),
            ..NONE
        };
        let at = |t, c: &BrandColors, m| resolve_icon_bg(t, c, m);
        assert_eq!(at(None, &teal, ThemeMode::Light), [0x1f, 0x6f, 0x78]);
        assert_eq!(
            at(Some("accent"), &teal, ThemeMode::Dark),
            [0x1f, 0x6f, 0x78]
        );
        assert_eq!(at(None, &NONE, ThemeMode::Light), [0x8c, 0x5c, 0x46]);
        assert_eq!(at(None, &NONE, ThemeMode::Dark), [0xf1, 0xe9, 0xd2]);
        assert_eq!(
            at(Some("sidebar"), &NONE, ThemeMode::Dark),
            [0x0a, 0x18, 0x1d]
        );
        assert_eq!(
            at(Some("sidebar"), &NONE, ThemeMode::Light),
            [0x10, 0x2d, 0x37]
        );
        assert_eq!(
            at(Some("highlight"), &NONE, ThemeMode::Light),
            [0xa9, 0x75, 0x2a]
        );
        assert_eq!(
            at(Some("highlight"), &NONE, ThemeMode::Dark),
            [0xc9, 0xa2, 0x4a]
        );
        assert_eq!(at(Some("black"), &teal, ThemeMode::Light), [0, 0, 0]);
        assert_eq!(at(Some("white"), &teal, ThemeMode::Dark), [255, 255, 255]);
        // A stored colour that is not #rrggbb must not panic or tint the icon oddly.
        let bad = BrandColors {
            accent: Some("teal"),
            ..NONE
        };
        assert_eq!(at(None, &bad, ThemeMode::Light), [0x8c, 0x5c, 0x46]);
    }

    #[test]
    fn render_puts_bg_in_the_corner_and_ink_in_the_centre() {
        let icon = square_icon([255, 255, 255]);
        let dark_bg = [0x1f, 0x6f, 0x78];
        let out = render_icon_png(&icon, dark_bg, ink_for(dark_bg), 512).unwrap();
        let decoded = image::load_from_memory(&out).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (512, 512));
        assert_eq!(pixel(&out, 2, 2), dark_bg);
        assert_eq!(pixel(&out, 256, 256), [255, 255, 255]);

        let light_bg = [0xf1, 0xe9, 0xd2];
        let out = render_icon_png(&icon, light_bg, ink_for(light_bg), 512).unwrap();
        assert_eq!(pixel(&out, 2, 2), light_bg);
        assert_eq!(pixel(&out, 256, 256), [0, 0, 0]);
    }

    #[test]
    fn render_ignores_the_icons_own_colour() {
        let bg = [0x1f, 0x6f, 0x78];
        let ink = [255, 255, 255];
        let from_red = render_icon_png(&square_icon([255, 0, 0]), bg, ink, 128).unwrap();
        let from_white = render_icon_png(&square_icon([255, 255, 255]), bg, ink, 128).unwrap();
        assert_eq!(pixel(&from_red, 64, 64), pixel(&from_white, 64, 64));
    }

    #[test]
    fn render_refuses_bytes_that_are_not_an_image() {
        assert!(render_icon_png(b"not an image", [0, 0, 0], [255, 255, 255], 64).is_err());
    }

    #[test]
    fn display_logo_draws_icons_and_leaves_images_alone() {
        let icon = square_icon([255, 255, 255]);
        let teal = BrandColors {
            accent: Some("#1f6f78"),
            ..NONE
        };
        let (mime, bytes) = display_logo(
            "icon",
            "image/png".into(),
            icon.clone(),
            None,
            None,
            &teal,
            ThemeMode::Light,
        );
        assert_eq!(mime, "image/png");
        assert_eq!(pixel(&bytes, 2, 2), [0x1f, 0x6f, 0x78]);

        let (_, untouched) = display_logo(
            "image",
            "image/png".into(),
            icon.clone(),
            None,
            None,
            &teal,
            ThemeMode::Light,
        );
        assert_eq!(untouched, icon);

        let (_, fallback) = display_logo(
            "icon",
            "image/png".into(),
            b"junk".to_vec(),
            None,
            None,
            &teal,
            ThemeMode::Light,
        );
        assert_eq!(fallback, b"junk");
    }

    #[test]
    fn a_dark_mode_tile_background_uses_the_dark_palette() {
        let teal = BrandColors {
            accent: Some("#1f6f78"),
            ..NONE
        };
        // Unset colours differ by theme, so the dark shade is the dark-mode default.
        assert_eq!(
            resolve_tile_bg(Some("sidebar_dark"), &NONE),
            [0x0a, 0x18, 0x1d]
        );
        assert_eq!(
            resolve_tile_bg(Some("highlight_dark"), &NONE),
            [0xc9, 0xa2, 0x4a]
        );
        assert_eq!(
            resolve_tile_bg(Some("accent_dark"), &NONE),
            [0xf1, 0xe9, 0xd2]
        );
        // A colour the Host set is the same in both themes.
        assert_eq!(
            resolve_tile_bg(Some("accent_dark"), &teal),
            [0x1f, 0x6f, 0x78]
        );
        // The light tokens, black, white and no choice are unchanged.
        assert_eq!(resolve_tile_bg(Some("accent"), &NONE), [0x8c, 0x5c, 0x46]);
        assert_eq!(resolve_tile_bg(None, &teal), [0x1f, 0x6f, 0x78]);
        assert_eq!(resolve_tile_bg(Some("black"), &teal), [0, 0, 0]);
        assert_eq!(resolve_tile_bg(Some("white"), &teal), [255, 255, 255]);
    }

    #[test]
    fn the_tile_ink_choice_picks_one_of_the_two_icon_colours() {
        let (light, dark) = (Some("black"), Some("white"));
        assert_eq!(tile_ink_token(Some("light"), light, dark), Some("black"));
        assert_eq!(tile_ink_token(Some("dark"), light, dark), Some("white"));
        // No choice, or one the app does not know, is the dark-surface colour.
        assert_eq!(tile_ink_token(None, light, dark), Some("white"));
        assert_eq!(tile_ink_token(Some("sideways"), light, dark), Some("white"));
        // The chosen colour may itself be unset, which means automatic downstream.
        assert_eq!(tile_ink_token(Some("light"), None, dark), None);
    }

    #[test]
    fn auto_ink_is_the_contrast_rule() {
        let bg = [0x1f, 0x6f, 0x78];
        assert_eq!(
            resolve_icon_ink(None, bg, &NONE, ThemeMode::Light),
            ink_for(bg)
        );
        assert_eq!(
            resolve_icon_ink(Some("auto"), bg, &NONE, ThemeMode::Light),
            ink_for(bg)
        );
        // A stored value the app does not know must not blank the icon.
        assert_eq!(
            resolve_icon_ink(Some("neon"), bg, &NONE, ThemeMode::Light),
            ink_for(bg)
        );
    }

    #[test]
    fn a_chosen_ink_uses_the_palette_colour() {
        let teal = BrandColors {
            accent: Some("#1f6f78"),
            ..NONE
        };
        let white = [255, 255, 255];
        let at = |t| resolve_icon_ink(t, white, &teal, ThemeMode::Light);
        assert_eq!(at(Some("accent")), [0x1f, 0x6f, 0x78]);
        assert_eq!(at(Some("black")), [0, 0, 0]);
        assert_eq!(at(Some("white")), [255, 255, 255]);
        assert_eq!(
            resolve_icon_ink(Some("sidebar"), white, &NONE, ThemeMode::Dark),
            [0x0a, 0x18, 0x1d]
        );
    }

    #[test]
    fn render_uses_the_given_ink() {
        let teal = [0x1f, 0x6f, 0x78];
        let out =
            render_icon_png(&square_icon([255, 255, 255]), [255, 255, 255], teal, 512).unwrap();
        assert_eq!(pixel(&out, 2, 2), [255, 255, 255]);
        assert_eq!(pixel(&out, 256, 256), teal);
    }

    #[test]
    fn display_logo_draws_the_chosen_ink_on_the_chosen_tile() {
        let teal = BrandColors {
            accent: Some("#1f6f78"),
            ..NONE
        };
        let (_, bytes) = display_logo(
            "icon",
            "image/png".into(),
            square_icon([255, 255, 255]),
            Some("white"),
            Some("accent"),
            &teal,
            ThemeMode::Light,
        );
        assert_eq!(pixel(&bytes, 2, 2), [255, 255, 255]);
        assert_eq!(pixel(&bytes, 256, 256), [0x1f, 0x6f, 0x78]);
    }
}
