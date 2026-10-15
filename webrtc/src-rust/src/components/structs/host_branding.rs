//! Host branding (white-labelling): product name, three palette tokens, icon or logo.
//! Singleton table, migration 071. `None` everywhere means "built-in default".
//!
//! These reach CSS custom properties on `:root` and a `<title>`, so a colour that is not a
//! colour is style injection, not a cosmetic bug. The DB repeats the colour and length rules
//! as CHECKs.

use serde::{Deserialize, Serialize};

/// Allow-listed so the value can be used as a component lookup key with no further escaping.
/// The frontend list must stay in step.
pub const BRAND_ICON_KEYS: &[&str] = &[
    "balance",
    "gavel",
    "account_balance",
    "description",
    "shield",
    "policy",
    "workspaces",
];

/// The branding GET is public and runs on every page load, so the logo rides the critical path.
pub const MAX_LOGO_BYTES: usize = 256 * 1024;
pub const MAX_PRODUCT_NAME_LEN: usize = 60;
pub const MAX_WELCOME_LINE_LEN: usize = 160;

/// Declared MIME paired with the magic bytes that must actually be present. No SVG: it can
/// carry `<script>` and renders inline.
const ALLOWED_LOGO_TYPES: &[(&str, &[&[u8]])] = &[
    ("image/png", &[b"\x89PNG\r\n\x1a\n"]),
    ("image/jpeg", &[b"\xFF\xD8\xFF"]),
    ("image/webp", &[b"RIFF"]), // second marker checked below
];

#[derive(Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct HostBrandingResponse {
    pub product_name: Option<String>,
    pub welcome_line: Option<String>,
    pub accent_color: Option<String>,
    pub sidebar_color: Option<String>,
    pub highlight_color: Option<String>,
    pub icon_key: Option<String>,
    pub logo_data_url: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct UpdateHostBrandingRequest {
    pub product_name: Option<String>,
    pub welcome_line: Option<String>,
    pub accent_color: Option<String>,
    pub sidebar_color: Option<String>,
    pub highlight_color: Option<String>,
    pub icon_key: Option<String>,
    pub logo_data_url: Option<String>,
}

/// Omitted and explicitly-emptied are different requests; a bare `Option<String>` collapses them.
#[derive(Debug, PartialEq, Eq)]
pub enum FieldUpdate {
    Unchanged,
    Clear,
    Set(String),
}

impl FieldUpdate {
    /// `(provided, value)` for the `CASE WHEN $n THEN $m ELSE col END` bind pair.
    pub fn to_bind(&self) -> (bool, Option<String>) {
        match self {
            FieldUpdate::Unchanged => (false, None),
            FieldUpdate::Clear => (true, None),
            FieldUpdate::Set(v) => (true, Some(v.clone())),
        }
    }
}

/// `#rrggbb` only. Lower-cased so the stored value is canonical.
pub fn validate_color(raw: Option<&String>, field: &str) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    let is_hex = trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
    if !is_hex {
        return Err(format!(
            "{field} must be a colour in #rrggbb form, e.g. #1f6f78."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_ascii_lowercase()))
}

/// Bidi and zero-width characters, which `char::is_control` does not cover -- they are
/// category Cf, not Cc. A right-to-left override in a name reverses the text rendered around
/// it, which is a spoofing tool rather than a formatting choice.
fn is_disallowed_in_name(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{200B}'..='\u{200F}'   // zero-width + LTR/RTL marks
            | '\u{202A}'..='\u{202E}' // bidi embedding/override
            | '\u{2066}'..='\u{2069}' // bidi isolates
            | '\u{FEFF}'              // zero-width no-break space
        )
}

/// Refuses characters that would restructure the plain-text chat transcript header this name
/// is concatenated into.
pub fn validate_product_name(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if trimmed.chars().any(is_disallowed_in_name) {
        return Err("The product name cannot contain control or text-direction characters.".into());
    }
    // Characters, not bytes -- matches the DB's char_length CHECK.
    if trimmed.chars().count() > MAX_PRODUCT_NAME_LEN {
        return Err(format!(
            "The product name cannot be longer than {MAX_PRODUCT_NAME_LEN} characters."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// Free text shown under the name on the landing page: same rules as the name, longer cap.
pub fn validate_welcome_line(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if trimmed.chars().any(is_disallowed_in_name) {
        return Err("The welcome line cannot contain control or text-direction characters.".into());
    }
    if trimmed.chars().count() > MAX_WELCOME_LINE_LEN {
        return Err(format!(
            "The welcome line cannot be longer than {MAX_WELCOME_LINE_LEN} characters."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

pub fn validate_icon_key(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if !BRAND_ICON_KEYS.contains(&trimmed) {
        return Err("That icon is not one of the available brand icons.".into());
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// Decoded rather than trusted: the declared MIME is caller-supplied, so the magic-byte check
/// is the one that matters.
pub fn validate_logo_data_url(raw: Option<&String>) -> Result<FieldUpdate, String> {
    use base64::Engine as _;

    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }

    let rest = trimmed
        .strip_prefix("data:")
        .ok_or_else(|| "The logo must be a data: URL.".to_string())?;
    let (mime, payload) = rest
        .split_once(";base64,")
        .ok_or_else(|| "The logo must be a base64-encoded data: URL.".to_string())?;

    let magics = ALLOWED_LOGO_TYPES
        .iter()
        .find(|(m, _)| *m == mime)
        .map(|(_, magics)| *magics)
        .ok_or_else(|| "The logo must be a PNG, JPEG or WebP image.".to_string())?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|_| "The logo is not valid base64.".to_string())?;

    if bytes.len() > MAX_LOGO_BYTES {
        return Err(format!(
            "The logo must be smaller than {} KB.",
            MAX_LOGO_BYTES / 1024
        ));
    }
    if !magics.iter().any(|m| bytes.starts_with(m)) {
        return Err("That file is not the image type it claims to be.".into());
    }
    // `RIFF` alone is any RIFF container, including audio.
    if mime == "image/webp" && !(bytes.len() > 12 && &bytes[8..12] == b"WEBP") {
        return Err("That file is not the image type it claims to be.".into());
    }

    Ok(FieldUpdate::Set(trimmed.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    fn s(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    fn data_url(mime: &str, bytes: &[u8]) -> Option<String> {
        Some(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n rest of the file";

    #[test]
    fn absent_is_unchanged_and_empty_clears() {
        assert_eq!(
            validate_color(None, "accent").unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_color(s("").as_ref(), "accent").unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(validate_product_name(None).unwrap(), FieldUpdate::Unchanged);
        assert_eq!(
            validate_product_name(s("  ").as_ref()).unwrap(),
            FieldUpdate::Clear
        );
    }

    #[test]
    fn a_valid_colour_is_canonicalised_to_lower_case() {
        assert_eq!(
            validate_color(s("#1F6F78").as_ref(), "accent").unwrap(),
            FieldUpdate::Set("#1f6f78".into())
        );
    }

    #[test]
    fn a_colour_that_is_not_rrggbb_is_refused() {
        for bad in [
            "red;background:url(//evil)",
            "red",
            "#fff",
            "rgb(1,2,3)",
            "#12345g",
            "#1234567",
        ] {
            assert!(
                validate_color(s(bad).as_ref(), "accent").is_err(),
                "accepted {bad:?}"
            );
        }
    }

    #[test]
    fn a_product_name_with_control_characters_is_refused() {
        assert!(validate_product_name(s("Acme\nLaw").as_ref()).is_err());
        assert!(validate_product_name(s("Acme\tLaw").as_ref()).is_err());
    }

    #[test]
    fn a_product_name_with_bidi_or_zero_width_characters_is_refused() {
        // Category Cf, so `is_control` alone misses these; a bidi override reverses the text
        // rendered around it.
        for bad in [
            "Acme\u{202E}Law",
            "Acme\u{200B}Law",
            "Acme\u{2066}Law",
            "Acme\u{FEFF}Law",
        ] {
            assert!(
                validate_product_name(s(bad).as_ref()).is_err(),
                "accepted {bad:?}"
            );
        }
        assert!(validate_product_name(s("Åcme Law & Co.").as_ref()).is_ok());
    }

    #[test]
    fn a_product_name_is_capped_in_characters_not_bytes() {
        let ok = "a".repeat(MAX_PRODUCT_NAME_LEN);
        assert_eq!(
            validate_product_name(s(&ok).as_ref()).unwrap(),
            FieldUpdate::Set(ok)
        );
        assert!(validate_product_name(s(&"a".repeat(MAX_PRODUCT_NAME_LEN + 1)).as_ref()).is_err());
        assert!(validate_product_name(s(&"ñ".repeat(MAX_PRODUCT_NAME_LEN)).as_ref()).is_ok());
    }

    #[test]
    fn welcome_line_rules() {
        assert_eq!(validate_welcome_line(None).unwrap(), FieldUpdate::Unchanged);
        assert_eq!(
            validate_welcome_line(s("  ").as_ref()).unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(
            validate_welcome_line(s("  Hello  ").as_ref()).unwrap(),
            FieldUpdate::Set("Hello".into())
        );
        assert!(validate_welcome_line(s("a\nb").as_ref()).is_err());
        assert!(validate_welcome_line(s("a\u{202E}b").as_ref()).is_err());
        let ok = "ñ".repeat(MAX_WELCOME_LINE_LEN);
        assert!(validate_welcome_line(s(&ok).as_ref()).is_ok());
        assert!(validate_welcome_line(s(&"a".repeat(MAX_WELCOME_LINE_LEN + 1)).as_ref()).is_err());
    }

    #[test]
    fn only_allow_listed_icons_are_accepted() {
        assert_eq!(
            validate_icon_key(s("balance").as_ref()).unwrap(),
            FieldUpdate::Set("balance".into())
        );
        assert!(validate_icon_key(s("../../etc/passwd").as_ref()).is_err());
        assert!(validate_icon_key(s("<script>").as_ref()).is_err());
    }

    #[test]
    fn a_real_png_is_accepted() {
        assert!(matches!(
            validate_logo_data_url(data_url("image/png", PNG).as_ref()).unwrap(),
            FieldUpdate::Set(_)
        ));
    }

    #[test]
    fn a_file_lying_about_its_type_is_refused() {
        assert!(validate_logo_data_url(
            data_url("image/png", b"<script>alert(1)</script>").as_ref()
        )
        .is_err());
    }

    #[test]
    fn svg_is_refused_even_though_it_is_an_image() {
        assert!(validate_logo_data_url(
            data_url("image/svg+xml", b"<svg><script/></svg>").as_ref()
        )
        .is_err());
    }

    #[test]
    fn a_riff_container_that_is_not_webp_is_refused() {
        assert!(validate_logo_data_url(
            data_url("image/webp", b"RIFF\x00\x00\x00\x00WAVEfmt ").as_ref()
        )
        .is_err());
        assert!(validate_logo_data_url(
            data_url("image/webp", b"RIFF\x00\x00\x00\x00WEBPVP8 ").as_ref()
        )
        .is_ok());
    }

    #[test]
    fn an_oversized_logo_is_refused() {
        let mut big = PNG.to_vec();
        big.resize(MAX_LOGO_BYTES + 1, 0);
        assert!(validate_logo_data_url(data_url("image/png", &big).as_ref()).is_err());
    }

    #[test]
    fn a_malformed_data_url_is_refused() {
        for bad in [
            "not-a-data-url",
            "data:image/png,notbase64",
            "data:image/png;base64,!!!!",
            "https://example.com/logo.png",
        ] {
            assert!(
                validate_logo_data_url(s(bad).as_ref()).is_err(),
                "accepted {bad:?}"
            );
        }
    }
}
