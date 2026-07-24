use chrono::{DateTime, Utc};
use image::{ImageBuffer, Rgb, RgbImage};
use imageproc::drawing::{draw_filled_rect_mut, draw_hollow_rect_mut, draw_text_mut};
use imageproc::rect::Rect;
use rusttype::{Font, Scale};

const FONT_REGULAR: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Regular.ttf");
const FONT_BOLD: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Bold.ttf");

const NAVY: Rgb<u8> = Rgb([26, 35, 126]);
const WHITE: Rgb<u8> = Rgb([255, 255, 255]);
const GOLD: Rgb<u8> = Rgb([255, 215, 0]);
const LIGHT: Rgb<u8> = Rgb([176, 190, 197]);

const W: u32 = 800;
const H: u32 = 500;

fn abbrev_npub(npub: &str) -> String {
    if npub.len() <= 20 {
        return npub.to_string();
    }
    format!("{}...{}", &npub[..12], &npub[npub.len() - 6..])
}

/// Per-role header label and accent color. Gold stays the default MIL - Online
/// mark; internal roles get a distinct accent so the cards read apart at a
/// glance while the layout, fonts, and border stay identical. `badge_type` is
/// the server-validated closed enum (see `account_badges_badge_type_check`);
/// an unknown value falls back to the type text uppercased with the gold accent
/// so the function stays total.
fn label_and_accent(badge_type: &str) -> (String, Rgb<u8>) {
    match badge_type {
        "lawyer" => ("VERIFIED LAWYER".to_string(), GOLD),
        "end_user" => ("END-USER".to_string(), GOLD),
        "tech_admin" => ("TECH ADMIN".to_string(), Rgb([0, 191, 165])), // teal
        "paralegal" => ("PARALEGAL".to_string(), Rgb([176, 190, 197])), // steel
        "super_admin" => ("SUPER ADMIN".to_string(), Rgb([255, 179, 0])), // amber
        other => (other.to_uppercase().replace('_', " "), GOLD),
    }
}

// Badge card — 800 × 500 px, JPEG 85% quality
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │ (double gold border, 2 px lines at offset 8 and 10)                     │
// │                                                                          │
// │  VERIFIED LAWYER                                 bold white 52 pt        │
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
// │  Auto Drafter                                    white regular 18 pt     │
// └──────────────────────────────────────────────────────────────────────────┘
//
//  Background: navy #1A237E  │  Text: white #FFFFFF  │  Accents: gold #FFD700
//  Secondary text: light grey #B0BEC5  │  Font: Liberation Sans (bundled)
pub fn generate_badge_image(
    full_name: &str,
    npub: &str,
    issued_at: DateTime<Utc>,
    badge_type: &str,
) -> Vec<u8> {
    let regular = Font::try_from_bytes(FONT_REGULAR).expect("bundled font is valid");
    let bold = Font::try_from_bytes(FONT_BOLD).expect("bundled font is valid");

    let (header, accent) = label_and_accent(badge_type);

    let mut img: RgbImage = ImageBuffer::from_pixel(W, H, NAVY);

    // Double gold border
    draw_hollow_rect_mut(&mut img, Rect::at(8, 8).of_size(W - 16, H - 16), GOLD);
    draw_hollow_rect_mut(&mut img, Rect::at(10, 10).of_size(W - 20, H - 20), GOLD);

    // Per-role header (e.g. "VERIFIED LAWYER", "TECH ADMIN")
    draw_text_mut(
        &mut img,
        WHITE,
        50,
        60,
        Scale::uniform(52.0),
        &bold,
        &header,
    );

    // Per-role accent line under title
    draw_filled_rect_mut(&mut img, Rect::at(50, 130).of_size(700, 3), accent);

    // Lawyer name
    draw_text_mut(
        &mut img,
        WHITE,
        50,
        160,
        Scale::uniform(38.0),
        &bold,
        full_name,
    );

    // Abbreviated NPub
    draw_text_mut(
        &mut img,
        LIGHT,
        50,
        230,
        Scale::uniform(20.0),
        &regular,
        &abbrev_npub(npub),
    );

    // Issued date
    let issued_str = format!("Issued: {}", issued_at.format("%Y-%m-%d"));
    draw_text_mut(
        &mut img,
        LIGHT,
        50,
        270,
        Scale::uniform(20.0),
        &regular,
        &issued_str,
    );

    // Footer separator
    draw_filled_rect_mut(&mut img, Rect::at(50, 400).of_size(700, 2), GOLD);

    // Footer
    draw_text_mut(
        &mut img,
        WHITE,
        50,
        420,
        Scale::uniform(18.0),
        &regular,
        "Auto Drafter",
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

    #[test]
    fn badge_generates_nonempty_jpeg_per_role() {
        for badge_type in [
            "lawyer",
            "end_user",
            "tech_admin",
            "paralegal",
            "super_admin",
        ] {
            let bytes = generate_badge_image(
                "Juan dela Cruz",
                "npub1qexampleexampleexampleexampleexampleexample",
                Utc::now(),
                badge_type,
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
}
