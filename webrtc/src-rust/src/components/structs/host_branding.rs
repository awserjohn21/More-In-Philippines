//! Host branding (white-labelling): product name, three palette tokens, icon or logo.
//! Singleton table, migration 071. `None` everywhere means "built-in default".
//!
//! These reach CSS custom properties on `:root` and a `<title>`, so a colour that is not a
//! colour is style injection, not a cosmetic bug. The DB repeats the colour and length rules
//! as CHECKs.

use serde::{Deserialize, Serialize};

use crate::components::services::brand_palette::OrgPalettes;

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

/// Palette tokens, not hex values, so an icon's tile follows later palette edits. A `_dark` token
/// is the dark-mode shade of that colour, which differs from the light one only where the Host has
/// left it at its built-in default. The frontend list (`TILE_BG_TOKENS` in `brandIcon.ts`) must
/// stay in step.
pub const TILE_BG_TOKENS: &[&str] = &[
    "accent",
    "sidebar",
    "highlight",
    "accent_dark",
    "sidebar_dark",
    "highlight_dark",
    "black",
    "white",
];

/// The icon's own colour: the tile tokens plus `auto`, which is white or black by contrast. The
/// frontend list (`ICON_INK_TOKENS` in `brandIcon.ts`) must stay in step.
pub const ICON_INK_TOKENS: &[&str] = &["auto", "accent", "sidebar", "highlight", "black", "white"];

/// Share of fully transparent pixels below which a PNG is a picture, not an icon. An icon is
/// recoloured through its alpha channel, so one with no clear canvas would become a solid tile.
const ICON_MIN_TRANSPARENT_SHARE: f64 = 0.10;
const ICON_NOT_TRANSPARENT: &str =
    "An icon needs a transparent background. Upload it as an Image instead, or remove the background.";

/// The branding GET is public and runs on every page load, so the logo rides the critical path.
pub const MAX_LOGO_BYTES: usize = 256 * 1024;
pub const MAX_PRODUCT_NAME_LEN: usize = 60;
pub const MAX_WELCOME_LINE_LEN: usize = 160;
pub const MAX_BANNER_HEADLINE_LEN: usize = 80;
pub const MAX_PRIVACY_ORG_NAME_LEN: usize = 120;
pub const MAX_PRIVACY_ORG_ADDRESS_LEN: usize = 400;
pub const MAX_PRIVACY_CONTACT_NAME_LEN: usize = 120;
pub const MAX_PRIVACY_CONTACT_EMAIL_LEN: usize = 254;
/// The banner is a large hero image, so it gets a bigger decoded cap than the logo.
pub const MAX_BANNER_IMAGE_BYTES: usize = 2 * 1024 * 1024;

/// Declared MIME paired with the magic bytes that must actually be present. No SVG here: it can
/// carry `<script>`, so only the logo takes one, through `validate_svg_logo`. An icon is never
/// one: the browser draws an SVG icon to a PNG first, because it is recoloured through its
/// transparency.
const ALLOWED_LOGO_TYPES: &[(&str, &[&[u8]])] = &[
    ("image/png", &[b"\x89PNG\r\n\x1a\n"]),
    ("image/jpeg", &[b"\xFF\xD8\xFF"]),
    ("image/webp", &[b"RIFF"]), // second marker checked below
];

#[derive(Debug, Default, Serialize, Deserialize, PartialEq, Eq, sqlx::FromRow)]
pub struct HostBrandingResponse {
    pub product_name: Option<String>,
    pub welcome_line: Option<String>,
    pub accent_color: Option<String>,
    pub sidebar_color: Option<String>,
    pub highlight_color: Option<String>,
    pub icon_key: Option<String>,
    pub logo_data_url: Option<String>,
    pub banner_headline: Option<String>,
    pub banner_image_data_url: Option<String>,
    pub privacy_org_name: Option<String>,
    pub privacy_org_address: Option<String>,
    pub privacy_contact_name: Option<String>,
    pub privacy_contact_email: Option<String>,
    pub logo_kind: String,
    pub icon_tile_bg: Option<String>,
    pub icon_tile_ink: Option<String>,
    pub icon_ink_light: Option<String>,
    pub icon_ink_dark: Option<String>,
    /// Worked out from the three colours above, never stored: `load` fills it in.
    #[sqlx(skip)]
    pub palettes: OrgPalettes,
    pub org_icon_data_url: Option<String>,
    pub org_icon_everywhere: bool,
}

/// Distinguishes an omitted key (`None`) from an explicit `null` (`Some(None)`), which the
/// banner fields treat as "clear".
fn nullable<'de, D>(d: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(d).map(Some)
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
    #[serde(default, deserialize_with = "nullable")]
    pub banner_headline: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub banner_image_data_url: Option<Option<String>>,
    pub privacy_org_name: Option<String>,
    pub privacy_org_address: Option<String>,
    pub privacy_contact_name: Option<String>,
    pub privacy_contact_email: Option<String>,
    pub logo_kind: Option<String>,
    pub icon_tile_bg: Option<String>,
    pub icon_tile_ink: Option<String>,
    pub icon_ink_light: Option<String>,
    pub icon_ink_dark: Option<String>,
    pub org_icon_data_url: Option<String>,
    pub org_icon_everywhere: Option<bool>,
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

/// Single-line free text: same character rules as the name, with a per-field label and cap.
fn validate_single_line(
    raw: Option<&String>,
    label: &str,
    max: usize,
) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if trimmed.chars().any(is_disallowed_in_name) {
        return Err(format!(
            "The {label} cannot contain control or text-direction characters."
        ));
    }
    if trimmed.chars().count() > max {
        return Err(format!(
            "The {label} cannot be longer than {max} characters."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

pub fn validate_privacy_org_name(raw: Option<&String>) -> Result<FieldUpdate, String> {
    validate_single_line(raw, "organisation name", MAX_PRIVACY_ORG_NAME_LEN)
}

pub fn validate_privacy_contact_name(raw: Option<&String>) -> Result<FieldUpdate, String> {
    validate_single_line(raw, "privacy contact name", MAX_PRIVACY_CONTACT_NAME_LEN)
}

/// Postal address: line breaks are kept ("\r\n" folded to "\n"), every other control and
/// text-direction character is refused.
pub fn validate_privacy_org_address(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let normalised = raw.replace("\r\n", "\n");
    let trimmed = normalised.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if trimmed
        .chars()
        .any(|c| c != '\n' && is_disallowed_in_name(c))
    {
        return Err("The address cannot contain control or text-direction characters.".into());
    }
    if trimmed.chars().count() > MAX_PRIVACY_ORG_ADDRESS_LEN {
        return Err(format!(
            "The address cannot be longer than {MAX_PRIVACY_ORG_ADDRESS_LEN} characters."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// Shape check only (one '@', local part, dotted domain, no whitespace); not deliverability.
pub fn validate_privacy_contact_email(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if trimmed.chars().count() > MAX_PRIVACY_CONTACT_EMAIL_LEN {
        return Err(format!(
            "The privacy contact email cannot be longer than {MAX_PRIVACY_CONTACT_EMAIL_LEN} characters."
        ));
    }
    let looks_ok = !trimmed
        .chars()
        .any(|c| c.is_whitespace() || is_disallowed_in_name(c))
        && trimmed.matches('@').count() == 1
        && trimmed.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty()
                && domain.contains('.')
                && !domain.starts_with('.')
                && !domain.ends_with('.')
        });
    if !looks_ok {
        return Err(
            "The privacy contact email must be an email address like name@example.org.".into(),
        );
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

/// `logo_kind` is NOT NULL, so an empty value resets to `image` rather than clearing.
pub fn validate_logo_kind(raw: Option<&String>) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    match raw.trim() {
        "" => Ok(FieldUpdate::Set("image".into())),
        kind @ ("image" | "icon") => Ok(FieldUpdate::Set(kind.into())),
        _ => Err("The logo type must be an image or an icon.".into()),
    }
}

/// One of the tile background tokens; `label` names the field in the error the Host reads.
pub fn validate_tile_bg(raw: Option<&String>, label: &str) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if !TILE_BG_TOKENS.contains(&trimmed) {
        return Err(format!(
            "{label} must be one of the brand colours, a dark-mode shade, black or white."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// One of `auto` or the palette tokens; `label` names the field in the error the Host reads.
pub fn validate_icon_ink(raw: Option<&String>, label: &str) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if !ICON_INK_TOKENS.contains(&trimmed) {
        return Err(format!(
            "{label} must be automatic, one of the brand colours, black or white."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// Which of the Host's two icon colours the outside logo uses. Stored as `light` or `dark`, not as
/// a colour, so it follows later edits to either ink.
pub fn validate_tile_ink(raw: Option<&String>, label: &str) -> Result<FieldUpdate, String> {
    let Some(raw) = raw else {
        return Ok(FieldUpdate::Unchanged);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(FieldUpdate::Clear);
    }
    if !matches!(trimmed, "light" | "dark") {
        return Err(format!(
            "{label} must be the light-surface or dark-surface colour."
        ));
    }
    Ok(FieldUpdate::Set(trimmed.to_string()))
}

/// An icon is a PNG with a clear canvas, because it is recoloured through its alpha channel.
/// Decoding is capped: the file is small but its declared dimensions are caller-controlled, and
/// an unbounded decode of a crafted PNG would allocate gigabytes.
pub fn check_icon_png(bytes: &[u8]) -> Result<(), String> {
    use image::{io::Limits, io::Reader, ImageFormat};

    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("An icon must be a PNG or SVG with a transparent background.".into());
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(128 * 1024 * 1024);
    let mut reader = Reader::with_format(std::io::Cursor::new(bytes), ImageFormat::Png);
    reader.limits(limits);
    let img = reader
        .decode()
        .map_err(|_| "That PNG could not be read.".to_string())?;
    if !img.color().has_alpha() {
        return Err(ICON_NOT_TRANSPARENT.into());
    }
    let pixels = img.to_rgba8();
    let clear = pixels.pixels().filter(|p| p.0[3] == 0).count();
    if (clear as f64) < ICON_MIN_TRANSPARENT_SHARE * pixels.pixels().len() as f64 {
        return Err(ICON_NOT_TRANSPARENT.into());
    }
    Ok(())
}

/// Decoded rather than trusted: the declared MIME is caller-supplied, so the magic-byte check
/// is the one that matters.
pub fn validate_logo_data_url(raw: Option<&String>) -> Result<FieldUpdate, String> {
    match raw.map(|r| r.trim()) {
        Some(r) if r.starts_with("data:image/svg+xml;base64,") => validate_svg_logo(r),
        _ => validate_image_data_url(raw, "logo", MAX_LOGO_BYTES),
    }
}

/// SVG is allowed for the logo only, because a firm's logo is often a transparent vector. It is a
/// document, not just an image: opened directly from `/api/host_branding/logo` it would run its
/// scripts on our origin. So anything that can run code or load another resource is refused here,
/// and the logo endpoint also serves it under a sandboxing policy (`served_logo_csp`).
fn validate_svg_logo(data_url: &str) -> Result<FieldUpdate, String> {
    use base64::Engine as _;
    let payload = &data_url["data:image/svg+xml;base64,".len()..];
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|_| "The logo is not valid base64.".to_string())?;
    if bytes.len() > MAX_LOGO_BYTES {
        return Err(format!(
            "The logo must be smaller than {} KB.",
            MAX_LOGO_BYTES / 1024
        ));
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| "That SVG is not readable text.".to_string())?
        .to_ascii_lowercase();
    if !text.contains("<svg") {
        return Err("That file is not an SVG image.".into());
    }
    const REFUSED: &[&str] = &[
        "<script",
        "javascript:",
        "<foreignobject",
        "<iframe",
        "<embed",
        "<object",
        "<!doctype",
        "<!entity",
        "@import",
        "url(http",
        "url(//",
        "<?xml-stylesheet",
    ];
    if REFUSED.iter().any(|bad| text.contains(bad))
        || has_event_handler(&text)
        || has_outside_link(&text)
    {
        return Err(
            "That SVG contains scripts or links to other files. Export it as a plain SVG, or upload a PNG."
                .into(),
        );
    }
    Ok(FieldUpdate::Set(data_url.to_string()))
}

/// Any `on…=` attribute (onload, onclick…), however it is spaced.
fn has_event_handler(text: &str) -> bool {
    let b = text.as_bytes();
    (1..b.len().saturating_sub(2)).any(|i| {
        b[i - 1].is_ascii_whitespace() && b[i] == b'o' && b[i + 1] == b'n' && {
            let rest = &b[i + 2..];
            let name = rest.iter().take_while(|c| c.is_ascii_alphabetic()).count();
            name > 0
                && rest[name..]
                    .iter()
                    .find(|c| !c.is_ascii_whitespace())
                    .is_some_and(|c| *c == b'=')
        }
    })
}

/// `href` (or `xlink:href`) pointing anywhere but an id inside this same file.
fn has_outside_link(text: &str) -> bool {
    text.match_indices("href").any(|(i, _)| {
        let after = text[i + 4..].trim_start();
        let Some(value) = after.strip_prefix('=') else {
            return false;
        };
        let value = value.trim_start().trim_start_matches(['"', '\'']);
        !value.starts_with('#')
    })
}

/// The extra policy the logo endpoint sends with an SVG: no scripts, no loads, sandboxed even when
/// someone opens the logo's address directly.
pub fn served_logo_csp(mime: &str) -> Option<&'static str> {
    (mime == "image/svg+xml")
        .then_some("default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
}

/// Same checks as the logo with the banner's larger cap. Omitted leaves it, `null` clears it.
pub fn validate_banner_image(raw: Option<&Option<String>>) -> Result<FieldUpdate, String> {
    match raw {
        None => Ok(FieldUpdate::Unchanged),
        Some(None) => Ok(FieldUpdate::Clear),
        Some(Some(v)) => validate_image_data_url(Some(v), "banner image", MAX_BANNER_IMAGE_BYTES),
    }
}

/// Short plain-text line over the banner image; same character rules as the welcome line.
pub fn validate_banner_headline(raw: Option<&Option<String>>) -> Result<FieldUpdate, String> {
    match raw {
        None => Ok(FieldUpdate::Unchanged),
        Some(None) => Ok(FieldUpdate::Clear),
        Some(Some(v)) => {
            let trimmed = v.trim();
            if trimmed.is_empty() {
                return Ok(FieldUpdate::Clear);
            }
            if trimmed.chars().any(is_disallowed_in_name) {
                return Err(
                    "The banner headline cannot contain control or text-direction characters."
                        .into(),
                );
            }
            if trimmed.chars().count() > MAX_BANNER_HEADLINE_LEN {
                return Err(format!(
                    "The banner headline cannot be longer than {MAX_BANNER_HEADLINE_LEN} characters."
                ));
            }
            Ok(FieldUpdate::Set(trimmed.to_string()))
        }
    }
}

/// Splits a stored image data URL into `(mime, bytes)`; `None` if malformed.
pub fn decode_data_url(data_url: &str) -> Option<(String, Vec<u8>)> {
    use base64::Engine as _;
    let rest = data_url.strip_prefix("data:")?;
    let (mime, payload) = rest.split_once(";base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()?;
    Some((mime.to_string(), bytes))
}

fn validate_image_data_url(
    raw: Option<&String>,
    label: &str,
    max_bytes: usize,
) -> Result<FieldUpdate, String> {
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
        .ok_or_else(|| format!("The {label} must be a data: URL."))?;
    let (mime, payload) = rest
        .split_once(";base64,")
        .ok_or_else(|| format!("The {label} must be a base64-encoded data: URL."))?;

    let magics = ALLOWED_LOGO_TYPES
        .iter()
        .find(|(m, _)| *m == mime)
        .map(|(_, magics)| *magics)
        .ok_or_else(|| format!("The {label} must be a PNG, JPEG or WebP image."))?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|_| format!("The {label} is not valid base64."))?;

    if bytes.len() > max_bytes {
        return Err(format!(
            "The {label} must be smaller than {} KB.",
            max_bytes / 1024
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

    // The mobile app and the embedded pages read these exact keys.
    #[test]
    fn response_serialises_palettes() {
        let mut r = HostBrandingResponse::default();
        r.palettes =
            crate::components::services::brand_palette::palettes(Some("#2e6b5a"), None, None);
        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(json["palettes"]["light"]["accent"], "#2e6b5a");
        assert_eq!(json["palettes"]["dark"]["bar"], "#0a181d");
        for key in [
            "surface",
            "card",
            "text",
            "on_accent",
            "on_bar",
            "highlight",
            "mark_ink",
        ] {
            assert!(json["palettes"]["dark"][key].is_string(), "missing {key}");
        }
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
    fn privacy_contact_rules() {
        assert_eq!(
            validate_privacy_org_name(None).unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_privacy_org_name(s("  ").as_ref()).unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(
            validate_privacy_org_name(s(" Acme Law ").as_ref()).unwrap(),
            FieldUpdate::Set("Acme Law".into())
        );
        assert!(validate_privacy_org_name(s("a\nb").as_ref()).is_err());
        assert!(validate_privacy_contact_name(s("a\u{202E}b").as_ref()).is_err());
        assert!(validate_privacy_org_name(s(&"a".repeat(121)).as_ref()).is_err());
        assert!(validate_privacy_contact_name(s(&"a".repeat(120)).as_ref()).is_ok());
    }

    #[test]
    fn privacy_address_keeps_line_breaks() {
        assert_eq!(
            validate_privacy_org_address(s("1 Main St\r\nManila").as_ref()).unwrap(),
            FieldUpdate::Set("1 Main St\nManila".into())
        );
        assert!(validate_privacy_org_address(s("a\tb").as_ref()).is_err());
        assert!(validate_privacy_org_address(s("a\u{200B}b").as_ref()).is_err());
        assert!(validate_privacy_org_address(s(&"a".repeat(401)).as_ref()).is_err());
        assert!(validate_privacy_org_address(s(&"a".repeat(400)).as_ref()).is_ok());
    }

    #[test]
    fn privacy_email_rules() {
        assert_eq!(
            validate_privacy_contact_email(s(" dpo@example.org ").as_ref()).unwrap(),
            FieldUpdate::Set("dpo@example.org".into())
        );
        assert_eq!(
            validate_privacy_contact_email(s("").as_ref()).unwrap(),
            FieldUpdate::Clear
        );
        for bad in [
            "dpo",
            "@example.org",
            "a@b",
            "a@@b.org",
            "a b@c.org",
            "a@b.org\n",
            "a@.org",
            "a@b.",
        ] {
            let r = validate_privacy_contact_email(s(bad).as_ref());
            // trailing newline is trimmed, so that one is valid
            if bad == "a@b.org\n" {
                assert!(r.is_ok());
            } else {
                assert!(r.is_err(), "{bad}");
            }
        }
        let long = format!("{}@example.org", "a".repeat(250));
        assert!(validate_privacy_contact_email(s(&long).as_ref()).is_err());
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

    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path fill="#fff" d="M0 0h10v10H0z"/></svg>"##;

    #[test]
    fn a_plain_svg_logo_is_accepted() {
        assert!(matches!(
            validate_logo_data_url(data_url("image/svg+xml", SVG.as_bytes()).as_ref()).unwrap(),
            FieldUpdate::Set(_)
        ));
    }

    #[test]
    fn an_svg_that_can_run_code_or_load_things_is_refused() {
        for bad in [
            r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><p>x</p></foreignObject></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="https://evil.example/s.svg#a"/></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/a.css);</style></svg>"#,
            "<html><body>not an svg</body></html>",
        ] {
            assert!(
                validate_logo_data_url(data_url("image/svg+xml", bad.as_bytes()).as_ref()).is_err(),
                "should refuse: {bad}"
            );
        }
    }

    #[test]
    fn an_svg_may_point_inside_itself() {
        let ok = r##"<svg xmlns="http://www.w3.org/2000/svg"><defs><path id="a" d="M0 0"/></defs><use href="#a"/></svg>"##;
        assert!(validate_logo_data_url(data_url("image/svg+xml", ok.as_bytes()).as_ref()).is_ok());
    }

    #[test]
    fn the_top_bar_image_still_refuses_svg() {
        let raw = data_url("image/svg+xml", SVG.as_bytes());
        assert!(validate_banner_image(Some(&raw)).is_err());
    }

    #[test]
    fn an_svg_logo_is_served_unable_to_run_anything() {
        let csp = served_logo_csp("image/svg+xml").expect("svg gets a policy");
        assert!(csp.contains("sandbox"));
        assert!(csp.contains("default-src 'none'"));
        assert_eq!(served_logo_csp("image/png"), None);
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

    #[test]
    fn banner_headline_rules() {
        assert_eq!(
            validate_banner_headline(None).unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_banner_headline(Some(&None)).unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(
            validate_banner_headline(Some(&s("  "))).unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(
            validate_banner_headline(Some(&s(" Hi "))).unwrap(),
            FieldUpdate::Set("Hi".into())
        );
        assert!(validate_banner_headline(Some(&s("a\nb"))).is_err());
        assert!(validate_banner_headline(Some(&s(&"a".repeat(81)))).is_err());
        assert!(validate_banner_headline(Some(&s(&"a".repeat(80)))).is_ok());
    }

    #[test]
    fn banner_image_has_its_own_larger_cap() {
        let mut mid = PNG.to_vec();
        mid.resize(MAX_LOGO_BYTES + 1, 0);
        assert!(validate_banner_image(Some(&data_url("image/png", &mid))).is_ok());
        let mut big = PNG.to_vec();
        big.resize(MAX_BANNER_IMAGE_BYTES + 1, 0);
        assert!(validate_banner_image(Some(&data_url("image/png", &big))).is_err());
        assert_eq!(
            validate_banner_image(Some(&None)).unwrap(),
            FieldUpdate::Clear
        );
        assert_eq!(validate_banner_image(None).unwrap(), FieldUpdate::Unchanged);
        assert!(validate_banner_image(Some(&s("data:image/gif;base64,AAAA"))).is_err());
        assert!(validate_banner_image(Some(&data_url("image/png", b"nope"))).is_err());
    }

    #[test]
    fn decode_data_url_round_trips() {
        let u = data_url("image/png", PNG).unwrap();
        let (mime, bytes) = decode_data_url(&u).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(bytes, PNG);
        assert!(decode_data_url("nope").is_none());
    }

    fn png_with_alpha(alpha_of: impl Fn(u32, u32) -> u8) -> Vec<u8> {
        let img =
            image::RgbaImage::from_fn(20, 20, |x, y| image::Rgba([255, 255, 255, alpha_of(x, y)]));
        let mut out = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        out
    }

    #[test]
    fn logo_kind_accepts_image_and_icon_only() {
        assert_eq!(validate_logo_kind(None).unwrap(), FieldUpdate::Unchanged);
        assert_eq!(
            validate_logo_kind(s("icon").as_ref()).unwrap(),
            FieldUpdate::Set("icon".into())
        );
        assert_eq!(
            validate_logo_kind(s(" image ").as_ref()).unwrap(),
            FieldUpdate::Set("image".into())
        );
        // The column is NOT NULL, so clearing means going back to the default kind.
        assert_eq!(
            validate_logo_kind(s("").as_ref()).unwrap(),
            FieldUpdate::Set("image".into())
        );
        assert!(validate_logo_kind(s("svg").as_ref()).is_err());
    }

    #[test]
    fn tile_bg_accepts_palette_dark_shades_and_empty_clears() {
        let label = "The outside logo's background colour";
        assert_eq!(
            validate_tile_bg(None, label).unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_tile_bg(s("").as_ref(), label).unwrap(),
            FieldUpdate::Clear
        );
        for token in [
            "accent",
            "sidebar",
            "highlight",
            "accent_dark",
            "sidebar_dark",
            "highlight_dark",
            "black",
            "white",
        ] {
            assert_eq!(
                validate_tile_bg(s(token).as_ref(), label).unwrap(),
                FieldUpdate::Set(token.into())
            );
        }
        for bad in [
            "#ffffff",
            "red",
            "Accent",
            "black_dark",
            "accent; drop table",
        ] {
            assert!(
                validate_tile_bg(s(bad).as_ref(), label).is_err(),
                "accepted {bad:?}"
            );
        }
    }

    #[test]
    fn icon_ink_accepts_auto_and_palette_tokens_and_empty_clears() {
        let label = "Light-mode icon colour";
        assert_eq!(
            validate_icon_ink(None, label).unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_icon_ink(s("").as_ref(), label).unwrap(),
            FieldUpdate::Clear
        );
        for token in ["auto", "accent", "sidebar", "highlight", "black", "white"] {
            assert_eq!(
                validate_icon_ink(s(token).as_ref(), label).unwrap(),
                FieldUpdate::Set(token.into())
            );
        }
        for bad in ["#ffffff", "red", "Auto", "auto; drop table"] {
            assert!(
                validate_icon_ink(s(bad).as_ref(), label).is_err(),
                "accepted {bad:?}"
            );
        }
    }

    #[test]
    fn tile_ink_accepts_light_and_dark_and_empty_clears() {
        let label = "The outside logo's icon colour";
        assert_eq!(
            validate_tile_ink(None, label).unwrap(),
            FieldUpdate::Unchanged
        );
        assert_eq!(
            validate_tile_ink(s("").as_ref(), label).unwrap(),
            FieldUpdate::Clear
        );
        for choice in ["light", "dark"] {
            assert_eq!(
                validate_tile_ink(s(choice).as_ref(), label).unwrap(),
                FieldUpdate::Set(choice.into())
            );
        }
        for bad in ["white", "auto", "Light", "light; drop table"] {
            assert!(
                validate_tile_ink(s(bad).as_ref(), label).is_err(),
                "accepted {bad:?}"
            );
        }
    }

    #[test]
    fn icon_png_accepts_transparent_png() {
        // A glyph in the middle of a clear canvas, like a real white icon.
        let png = png_with_alpha(|x, y| {
            if (5..15).contains(&x) && (5..15).contains(&y) {
                255
            } else {
                0
            }
        });
        assert!(check_icon_png(&png).is_ok());
    }

    #[test]
    fn icon_png_rejects_opaque_png() {
        let png = png_with_alpha(|_, _| 255);
        let err = check_icon_png(&png).unwrap_err();
        assert!(err.contains("transparent background"), "{err}");
    }

    #[test]
    fn icon_png_rejects_png_with_no_alpha_channel() {
        let img = image::RgbImage::from_pixel(20, 20, image::Rgb([255, 255, 255]));
        let mut out = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
            .unwrap();
        assert!(check_icon_png(&out).is_err());
    }

    #[test]
    fn icon_png_rejects_jpeg_and_garbage() {
        assert!(check_icon_png(b"\xFF\xD8\xFF\xE0 jpeg-ish").is_err());
        assert!(check_icon_png(PNG).is_err());
        assert!(check_icon_png(b"").is_err());
    }
}
