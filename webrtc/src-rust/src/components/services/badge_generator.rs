use chrono::{DateTime, Utc};
use image::{ImageBuffer, Rgb, RgbImage};
use imageproc::drawing::{draw_filled_rect_mut, draw_hollow_rect_mut, draw_text_mut, text_size};
use imageproc::rect::Rect;
use rusttype::{Font, Scale};

const FONT_REGULAR: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Regular.ttf");
const FONT_BOLD: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Bold.ttf");

// The badge is generated server-side, where the MUI theme does not reach, so these mirror
// its tokens by hand. Keep them in step with `src/theme.ts` if that palette moves.
//
// Was Material indigo on pure white with `#FFD700` gold — a palette from nowhere in this
// product, which made the badge the one artifact that did not look like MoreInLaw.

/// Badge ground — the Host Dashboard brief's `--badge-bg`, a deeper teal than the app's ink.
const GROUND: Rgb<u8> = Rgb([23, 65, 79]); // #17414F
/// Primary text: theme `brand.onDark`, the ivory used on every dark surface in the app.
const INK: Rgb<u8> = Rgb([247, 237, 228]); // #F7EDE4
/// Borders and rules: theme `brand.goldBright`, documented as gold ON dark surfaces.
const GOLD: Rgb<u8> = Rgb([231, 184, 79]); // #E7B84F
/// Secondary text: the brief's dark-mode `--text-secondary`.
const MUTED: Rgb<u8> = Rgb([157, 178, 184]); // #9DB2B8
/// Paralegal accent — sage, matching that role's colour in the dashboard's own
/// permission cards (dark-mode variant, since this sits on a dark ground).
const SAGE: Rgb<u8> = Rgb([95, 160, 133]); // #5FA085
/// Host accent — clay, same source as `SAGE` above.
const CLAY: Rgb<u8> = Rgb([206, 129, 99]); // #CE8163

const W: u32 = 800;
const H: u32 = 500;

/// Left inset for every drawn string, and the width they must fit inside. 800 - 50 - 700
/// leaves the same 50px on the right, so the gold border keeps a margin on both sides.
const TEXT_X: i32 = 50;
const TEXT_MAX_W: i32 = 700;

/// Longest prefix of `text` that fits `max_width`, with an ellipsis when it had to be cut.
///
/// `draw_text_mut` takes no width and does not wrap: it draws from `x` until the string
/// ends and is then silently clipped by the image edge. A long name therefore ran straight
/// through the gold border and off the card, which read as the badge having no right margin.
///
/// Steps by CHARACTER, never byte offset — names carry multi-byte characters and slicing
/// `&str` by byte would panic on one.
fn fit_text(text: &str, font: &Font, scale: Scale, max_width: i32) -> String {
    if text_size(scale, font, text).0 <= max_width {
        return text.to_string();
    }
    // Three dots rather than U+2026: the bundled font is guaranteed to have them, and a
    // missing glyph would render as a silent gap.
    const ELLIPSIS: &str = "...";
    let chars: Vec<char> = text.chars().collect();
    for take in (0..chars.len()).rev() {
        let candidate = format!(
            "{}{ELLIPSIS}",
            chars[..take].iter().collect::<String>().trim_end()
        );
        if text_size(scale, font, &candidate).0 <= max_width {
            return candidate;
        }
    }
    // Not even the ellipsis fits; there is nothing sensible to draw.
    String::new()
}

fn abbrev_npub(npub: &str) -> String {
    if npub.len() <= 20 {
        return npub.to_string();
    }
    format!("{}...{}", &npub[..12], &npub[npub.len() - 6..])
}

/// Per-role header label and accent color. Gold stays the default MoreInLaw
/// mark; internal roles get a distinct accent so the cards read apart at a
/// glance while the layout, fonts, and border stay identical. `badge_type` is
/// the server-validated closed enum (see `account_badges_badge_type_check`);
/// an unknown value falls back to the type text uppercased with the gold accent
/// so the function stays total.
fn label_and_accent(badge_type: &str) -> (String, Rgb<u8>) {
    match badge_type {
        // Exact casing, not auto-uppercased like every other role below: "MoreInLawyer" is a
        // brand term (matching the MoreInLaw product name), matching the
        // "certified-moreinlawyer" NIP-58 definition slug and the "Certified MoreInLawyer"
        // alt text used elsewhere in the app.
        "lawyer" => ("CERTIFIED MoreInLawyer".to_string(), GOLD),
        "paralegal" => ("PARALEGAL".to_string(), SAGE),
        "host" => ("HOST".to_string(), CLAY),
        other => (other.to_uppercase().replace('_', " "), GOLD),
    }
}

// Badge card — 800 × 500 px, JPEG 85% quality
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │ (double gold border, 2 px lines at offset 8 and 10)                     │
// │                                                                          │
// │  CERTIFIED MoreInLawyer                          bold white 52 pt        │
// │                                                                          │
// │  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  gold accent line 3 px  │
// │                                                                          │
// │  Juan dela Cruz                                  bold white 38 pt        │
// │                                                                          │
// │                                                                          │
// │  npub1qexample...x0f9                            grey regular 20 pt      │
// │  Issued: 2026-05-29                              grey regular 20 pt      │
// │                                                                          │
// │                                                                          │
// │                                                                          │
// │                                                                          │
// │  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  gold separator 2 px    │
// │  MoreInLaw                                       white regular 18 pt     │
// └──────────────────────────────────────────────────────────────────────────┘
//
//  Ground: deep teal #17414F  │  Text: ivory #F7EDE4  │  Accents: gold #E7B84F
//  Secondary text: #9DB2B8  │  Font: Liberation Sans (bundled)
pub fn generate_badge_image(
    full_name: &str,
    npub: &str,
    issued_at: DateTime<Utc>,
    badge_type: &str,
    product_name: &str,
) -> Vec<u8> {
    let regular = Font::try_from_bytes(FONT_REGULAR).expect("bundled font is valid");
    let bold = Font::try_from_bytes(FONT_BOLD).expect("bundled font is valid");

    let (header, accent) = label_and_accent(badge_type);

    let mut img: RgbImage = ImageBuffer::from_pixel(W, H, GROUND);

    // Double gold border
    draw_hollow_rect_mut(&mut img, Rect::at(8, 8).of_size(W - 16, H - 16), GOLD);
    draw_hollow_rect_mut(&mut img, Rect::at(10, 10).of_size(W - 20, H - 20), GOLD);

    // Per-role header (e.g. "VERIFIED LAWYER", "TECH ADMIN")
    draw_text_mut(
        &mut img,
        INK,
        TEXT_X,
        60,
        Scale::uniform(52.0),
        &bold,
        &fit_text(&header, &bold, Scale::uniform(52.0), TEXT_MAX_W),
    );

    // Per-role accent line under title
    draw_filled_rect_mut(&mut img, Rect::at(50, 130).of_size(700, 3), accent);

    // Lawyer name
    draw_text_mut(
        &mut img,
        INK,
        TEXT_X,
        160,
        Scale::uniform(38.0),
        &bold,
        &fit_text(full_name, &bold, Scale::uniform(38.0), TEXT_MAX_W),
    );

    // Abbreviated NPub
    draw_text_mut(
        &mut img,
        MUTED,
        TEXT_X,
        230,
        Scale::uniform(20.0),
        &regular,
        &fit_text(
            &abbrev_npub(npub),
            &regular,
            Scale::uniform(20.0),
            TEXT_MAX_W,
        ),
    );

    // Issued date
    let issued_str = format!("Issued: {}", issued_at.format("%Y-%m-%d"));
    draw_text_mut(
        &mut img,
        MUTED,
        TEXT_X,
        270,
        Scale::uniform(20.0),
        &regular,
        &fit_text(&issued_str, &regular, Scale::uniform(20.0), TEXT_MAX_W),
    );

    // Footer separator
    draw_filled_rect_mut(&mut img, Rect::at(50, 400).of_size(700, 2), GOLD);

    // Footer
    draw_text_mut(
        &mut img,
        INK,
        50,
        420,
        Scale::uniform(18.0),
        &regular,
        &fit_text(product_name, &regular, Scale::uniform(18.0), TEXT_MAX_W),
    );

    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageOutputFormat::Jpeg(85))
        .expect("JPEG encoding cannot fail for an in-memory buffer");
    buf.into_inner()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    // The role was renamed super_admin -> host (migrations 081/100/105); the badge said the old name.
    #[test]
    fn the_host_badge_says_host() {
        assert_eq!(label_and_accent("host").0, "HOST");
    }

    #[test]
    fn badge_generates_nonempty_jpeg_per_role() {
        for badge_type in ["lawyer", "paralegal", "host"] {
            let bytes = generate_badge_image(
                "Juan dela Cruz",
                "npub1qexampleexampleexampleexampleexampleexample",
                Utc::now(),
                badge_type,
                "MoreInLaw",
            );
            assert!(!bytes.is_empty(), "empty JPEG for {badge_type}");
            // JPEG SOI marker
            assert_eq!(
                &bytes[..3],
                &[0xFF, 0xD8, 0xFF],
                "bad JPEG header for {badge_type}"
            );
        }
    }

    #[test]
    fn fit_text_leaves_a_string_that_already_fits_alone() {
        let bold = Font::try_from_bytes(FONT_BOLD).unwrap();
        let scale = Scale::uniform(38.0);
        assert_eq!(
            fit_text("Juan dela Cruz", &bold, scale, TEXT_MAX_W),
            "Juan dela Cruz"
        );
    }

    #[test]
    fn fit_text_truncates_an_overlong_name_to_within_the_margin() {
        let bold = Font::try_from_bytes(FONT_BOLD).unwrap();
        let scale = Scale::uniform(38.0);
        let long = "Bartholomew Featherstonehaugh-Villanueva de los Santos y Montenegro III";

        // Guard the premise: this must genuinely overflow, or the test proves nothing.
        assert!(text_size(scale, &bold, long).0 > TEXT_MAX_W);

        let fitted = fit_text(long, &bold, scale, TEXT_MAX_W);
        assert!(
            fitted.ends_with("..."),
            "expected an ellipsis, got {fitted:?}"
        );
        assert!(
            text_size(scale, &bold, &fitted).0 <= TEXT_MAX_W,
            "still overflows the card at {}px",
            text_size(scale, &bold, &fitted).0
        );
    }

    #[test]
    fn fit_text_steps_by_character_not_byte() {
        let bold = Font::try_from_bytes(FONT_BOLD).unwrap();
        let scale = Scale::uniform(38.0);
        // Slicing this by byte offset would panic mid-character.
        let name = "Ñoño Güéçvárez-Ångström ".repeat(6);
        let fitted = fit_text(&name, &bold, scale, TEXT_MAX_W);
        assert!(text_size(scale, &bold, &fitted).0 <= TEXT_MAX_W);
    }

    #[test]
    fn badge_with_an_overlong_name_still_encodes() {
        let bytes = generate_badge_image(
            &"Extremely Long Attorney Name ".repeat(8),
            "npub1qexampleexampleexampleexampleexampleexample",
            Utc::now(),
            "lawyer",
            "MoreInLaw",
        );
        assert_eq!(&bytes[..3], &[0xFF, 0xD8, 0xFF]);
    }
}
