//! Host branding config. GET is public -- the login and landing pages are branded before
//! anyone authenticates. PUT is Super Admin only (scope guard in `main.rs`).
//!
//! Runtime `sqlx::query` rather than the macros, so a new table
//! does not force a `.sqlx/` regeneration on every branch that builds this.

use actix_web::{web, HttpRequest, HttpResponse};
use serde::Deserialize;
use sqlx::PgPool;
use tracing::error;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::brand_icon::{display_logo, BrandColors, ThemeMode};
use crate::components::structs::host_branding::{
    check_icon_png, decode_data_url, validate_banner_headline, validate_banner_image,
    validate_color, validate_icon_bg, validate_icon_ink, validate_icon_key, validate_logo_data_url,
    validate_logo_kind, validate_privacy_contact_email, validate_privacy_contact_name,
    validate_privacy_org_address, validate_privacy_org_name, validate_product_name,
    validate_welcome_line, FieldUpdate, HostBrandingResponse, UpdateHostBrandingRequest,
};

const SELECT_COLS: &str =
    "product_name, welcome_line, accent_color, sidebar_color, highlight_color, \
                           icon_key, logo_data_url, banner_headline, banner_image_data_url, \
                           privacy_org_name, privacy_org_address, privacy_contact_name, \
                           privacy_contact_email, logo_kind, icon_bg_light, icon_bg_dark, \
                           icon_ink_light, icon_ink_dark";

async fn load(pool: &PgPool) -> Result<HostBrandingResponse, ApiError> {
    let row: Option<HostBrandingResponse> = sqlx::query_as(&format!(
        "SELECT {SELECT_COLS} FROM host_branding WHERE id = 1"
    ))
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_BRANDING] failed to load branding");
        ApiError::Db(e)
    })?;

    // A missing row is the default branding, not an error: the instance simply looks as built.
    let mut branding = row.unwrap_or_default();
    if branding.logo_kind.is_empty() {
        branding.logo_kind = "image".into();
    }
    Ok(branding)
}

/// An `icon` is recoloured through its alpha channel, so a saved icon must be a transparent
/// PNG. Checked against the logo as it will be after this save, which may be the stored one:
/// switching the kind alone must not make an opaque photo the icon.
async fn check_icon_after_save(
    pool: &PgPool,
    kind: &FieldUpdate,
    logo: &FieldUpdate,
) -> Result<(), ApiError> {
    if matches!(kind, FieldUpdate::Unchanged)
        && matches!(logo, FieldUpdate::Unchanged | FieldUpdate::Clear)
    {
        return Ok(());
    }
    let stored: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT logo_kind, logo_data_url FROM host_branding WHERE id = 1")
            .fetch_optional(pool)
            .await
            .map_err(|e| {
                error!(error = ?e, "[HOST_BRANDING] failed to load logo for icon check");
                ApiError::Db(e)
            })?;
    let (stored_kind, stored_logo) = stored.unwrap_or_else(|| ("image".into(), None));
    let kind = match kind {
        FieldUpdate::Set(k) => k.clone(),
        _ => stored_kind,
    };
    let logo = match logo {
        FieldUpdate::Set(l) => Some(l.clone()),
        FieldUpdate::Clear => None,
        FieldUpdate::Unchanged => stored_logo,
    };
    if kind != "icon" {
        return Ok(());
    }
    let Some((_, bytes)) = logo.as_deref().and_then(decode_data_url) else {
        return Ok(());
    };
    check_icon_png(&bytes).map_err(|m| bad_field("BRANDING_ICON_NOT_TRANSPARENT", m))
}

/// 400 carrying a machine code so the frontend can point at the offending field.
fn bad_field(code: &'static str, message: String) -> ApiError {
    ApiError::Coded {
        status: actix_web::http::StatusCode::BAD_REQUEST,
        code,
        message,
    }
}

/// The columns the logo URL needs to draw the logo.
#[derive(Default, sqlx::FromRow)]
struct LogoRow {
    logo_kind: String,
    logo_data_url: Option<String>,
    accent_color: Option<String>,
    sidebar_color: Option<String>,
    highlight_color: Option<String>,
    icon_bg_light: Option<String>,
    icon_bg_dark: Option<String>,
    icon_ink_light: Option<String>,
    icon_ink_dark: Option<String>,
}

/// What the logo URL returns: the stored image, or an icon already drawn on its tile.
fn served_logo(row: &LogoRow, mode: ThemeMode) -> Option<(String, Vec<u8>)> {
    let (mime, bytes) = row.logo_data_url.as_deref().and_then(decode_data_url)?;
    let colors = BrandColors {
        accent: row.accent_color.as_deref(),
        sidebar: row.sidebar_color.as_deref(),
        highlight: row.highlight_color.as_deref(),
    };
    let (bg, ink) = match mode {
        ThemeMode::Light => (&row.icon_bg_light, &row.icon_ink_light),
        ThemeMode::Dark => (&row.icon_bg_dark, &row.icon_ink_dark),
    };
    Some(display_logo(
        &row.logo_kind,
        mime,
        bytes,
        bg.as_deref(),
        ink.as_deref(),
        &colors,
        mode,
    ))
}

#[derive(Deserialize)]
pub struct LogoQuery {
    mode: Option<String>,
}

/// GET /api/host_branding/logo — public. The logo as an image, so it can be a Nostr `picture`.
/// Relays have no theme, so they get the light tile; `?mode=dark` is for the mobile app.
pub async fn get_host_branding_logo(
    pool: web::Data<PgPool>,
    query: web::Query<LogoQuery>,
) -> Result<HttpResponse, ApiError> {
    let row: Option<LogoRow> = sqlx::query_as(
        "SELECT logo_kind, logo_data_url, accent_color, sidebar_color, highlight_color, \
                icon_bg_light, icon_bg_dark, icon_ink_light, icon_ink_dark \
         FROM host_branding WHERE id = 1",
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_BRANDING] failed to load logo");
        ApiError::Db(e)
    })?;
    let mode = match query.mode.as_deref() {
        Some("dark") => ThemeMode::Dark,
        _ => ThemeMode::Light,
    };
    let (mime, bytes) = row
        .as_ref()
        .and_then(|r| served_logo(r, mode))
        .ok_or_else(|| ApiError::NotFound("No logo is set.".into()))?;
    Ok(HttpResponse::Ok()
        .insert_header(("Content-Type", mime))
        .insert_header(("Cache-Control", "public, max-age=300"))
        .insert_header(("X-Content-Type-Options", "nosniff"))
        .body(bytes))
}

/// GET /api/host_branding — public.
pub async fn get_host_branding(pool: web::Data<PgPool>) -> Result<HttpResponse, ApiError> {
    let branding = load(pool.get_ref()).await?;
    Ok(HttpResponse::Ok()
        // Not cached. This was `max-age=60` to spare a database hit per page load, which made
        // a save look like it had failed: the Host changed the branding, reloaded, and the
        // browser served its own copy from before the save for the next minute. A singleton
        // primary-key lookup is not worth that, and branding is exactly the thing an operator
        // reloads to confirm.
        .insert_header(("Cache-Control", "no-store"))
        .json(branding))
}

/// PUT /api/host/branding — Super Admin only.
///
/// Every field is optional: omitted leaves the stored value, `""` clears it back to the
/// built-in default. Validation is all-or-nothing, so a bad colour cannot land a half-applied
/// theme.
pub async fn update_host_branding(
    req: HttpRequest,
    pool: web::Data<PgPool>,
    body: web::Json<UpdateHostBrandingRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;

    let name = validate_product_name(body.product_name.as_ref()).map_err(ApiError::BadRequest)?;
    let welcome =
        validate_welcome_line(body.welcome_line.as_ref()).map_err(ApiError::BadRequest)?;
    let accent = validate_color(body.accent_color.as_ref(), "Accent colour")
        .map_err(ApiError::BadRequest)?;
    let sidebar = validate_color(body.sidebar_color.as_ref(), "Sidebar colour")
        .map_err(ApiError::BadRequest)?;
    let highlight = validate_color(body.highlight_color.as_ref(), "Highlight colour")
        .map_err(ApiError::BadRequest)?;
    let icon = validate_icon_key(body.icon_key.as_ref()).map_err(ApiError::BadRequest)?;
    let logo = validate_logo_data_url(body.logo_data_url.as_ref()).map_err(ApiError::BadRequest)?;
    let banner_headline = validate_banner_headline(body.banner_headline.as_ref())
        .map_err(|m| bad_field("INVALID_BANNER_HEADLINE", m))?;
    let banner_image = validate_banner_image(body.banner_image_data_url.as_ref())
        .map_err(|m| bad_field("INVALID_BANNER_IMAGE", m))?;
    let logo_kind = validate_logo_kind(body.logo_kind.as_ref())
        .map_err(|m| bad_field("BRANDING_LOGO_KIND_INVALID", m))?;
    let icon_bg_light = validate_icon_bg(body.icon_bg_light.as_ref(), "The light-mode icon colour")
        .map_err(|m| bad_field("BRANDING_ICON_BG_INVALID", m))?;
    let icon_bg_dark = validate_icon_bg(body.icon_bg_dark.as_ref(), "The dark-mode icon colour")
        .map_err(|m| bad_field("BRANDING_ICON_BG_INVALID", m))?;
    let icon_ink_light =
        validate_icon_ink(body.icon_ink_light.as_ref(), "The light-mode icon colour")
            .map_err(|m| bad_field("BRANDING_ICON_INK_INVALID", m))?;
    let icon_ink_dark = validate_icon_ink(body.icon_ink_dark.as_ref(), "The dark-mode icon colour")
        .map_err(|m| bad_field("BRANDING_ICON_INK_INVALID", m))?;
    check_icon_after_save(pool.get_ref(), &logo_kind, &logo).await?;
    let privacy_org = validate_privacy_org_name(body.privacy_org_name.as_ref())
        .map_err(|m| bad_field("INVALID_PRIVACY_CONTACT", m))?;
    let privacy_addr = validate_privacy_org_address(body.privacy_org_address.as_ref())
        .map_err(|m| bad_field("INVALID_PRIVACY_CONTACT", m))?;
    let privacy_cname = validate_privacy_contact_name(body.privacy_contact_name.as_ref())
        .map_err(|m| bad_field("INVALID_PRIVACY_CONTACT", m))?;
    let privacy_email = validate_privacy_contact_email(body.privacy_contact_email.as_ref())
        .map_err(|m| bad_field("INVALID_PRIVACY_CONTACT", m))?;

    let (name_set, name_val) = name.to_bind();
    let (welcome_set, welcome_val) = welcome.to_bind();
    let (accent_set, accent_val) = accent.to_bind();
    let (sidebar_set, sidebar_val) = sidebar.to_bind();
    let (highlight_set, highlight_val) = highlight.to_bind();
    let (icon_set, icon_val) = icon.to_bind();
    let (logo_set, logo_val) = logo.to_bind();
    let (headline_set, headline_val) = banner_headline.to_bind();
    let (banner_img_set, banner_img_val) = banner_image.to_bind();
    let (p_org_set, p_org_val) = privacy_org.to_bind();
    let (p_addr_set, p_addr_val) = privacy_addr.to_bind();
    let (p_cname_set, p_cname_val) = privacy_cname.to_bind();
    let (p_email_set, p_email_val) = privacy_email.to_bind();
    let (kind_set, kind_val) = logo_kind.to_bind();
    let (bg_light_set, bg_light_val) = icon_bg_light.to_bind();
    let (bg_dark_set, bg_dark_val) = icon_bg_dark.to_bind();
    let (ink_light_set, ink_light_val) = icon_ink_light.to_bind();
    let (ink_dark_set, ink_dark_val) = icon_ink_dark.to_bind();

    // The row is seeded by the migration, but an ON CONFLICT upsert means a database that
    // somehow lost it still takes the write rather than silently updating nothing.
    sqlx::query(
        "INSERT INTO host_branding (id, product_name, accent_color, sidebar_color,
                                    highlight_color, icon_key, logo_data_url,
                                    welcome_line, banner_headline, banner_image_data_url,
                                    privacy_org_name, privacy_org_address,
                                    privacy_contact_name, privacy_contact_email,
                                    logo_kind, icon_bg_light, icon_bg_dark,
                                    icon_ink_light, icon_ink_dark,
                                    updated_by_user_id, updated_at)
         VALUES (1, $2, $4, $6, $8, $10, $12, $15, $17, $19,
                 $21, $23, $25, $27, COALESCE($29, 'image'), $31, $33, $35, $37, $13, now())
         ON CONFLICT (id) DO UPDATE SET
             product_name    = CASE WHEN $1  THEN $2  ELSE host_branding.product_name    END,
             accent_color    = CASE WHEN $3  THEN $4  ELSE host_branding.accent_color    END,
             sidebar_color   = CASE WHEN $5  THEN $6  ELSE host_branding.sidebar_color   END,
             highlight_color = CASE WHEN $7  THEN $8  ELSE host_branding.highlight_color END,
             icon_key        = CASE WHEN $9  THEN $10 ELSE host_branding.icon_key        END,
             logo_data_url   = CASE WHEN $11 THEN $12 ELSE host_branding.logo_data_url   END,
             welcome_line    = CASE WHEN $14 THEN $15 ELSE host_branding.welcome_line    END,
             banner_headline = CASE WHEN $16 THEN $17 ELSE host_branding.banner_headline END,
             banner_image_data_url =
                 CASE WHEN $18 THEN $19 ELSE host_branding.banner_image_data_url END,
             privacy_org_name = CASE WHEN $20 THEN $21 ELSE host_branding.privacy_org_name END,
             privacy_org_address =
                 CASE WHEN $22 THEN $23 ELSE host_branding.privacy_org_address END,
             privacy_contact_name =
                 CASE WHEN $24 THEN $25 ELSE host_branding.privacy_contact_name END,
             privacy_contact_email =
                 CASE WHEN $26 THEN $27 ELSE host_branding.privacy_contact_email END,
             logo_kind     = CASE WHEN $28 THEN $29 ELSE host_branding.logo_kind     END,
             icon_bg_light = CASE WHEN $30 THEN $31 ELSE host_branding.icon_bg_light END,
             icon_bg_dark  = CASE WHEN $32 THEN $33 ELSE host_branding.icon_bg_dark  END,
             icon_ink_light = CASE WHEN $34 THEN $35 ELSE host_branding.icon_ink_light END,
             icon_ink_dark  = CASE WHEN $36 THEN $37 ELSE host_branding.icon_ink_dark  END,
             updated_by_user_id = $13,
             updated_at         = now()",
    )
    .bind(name_set)
    .bind(name_val)
    .bind(accent_set)
    .bind(accent_val)
    .bind(sidebar_set)
    .bind(sidebar_val)
    .bind(highlight_set)
    .bind(highlight_val)
    .bind(icon_set)
    .bind(icon_val)
    .bind(logo_set)
    .bind(logo_val)
    .bind(claims.user_id)
    .bind(welcome_set)
    .bind(welcome_val)
    .bind(headline_set)
    .bind(headline_val)
    .bind(banner_img_set)
    .bind(banner_img_val)
    .bind(p_org_set)
    .bind(p_org_val)
    .bind(p_addr_set)
    .bind(p_addr_val)
    .bind(p_cname_set)
    .bind(p_cname_val)
    .bind(p_email_set)
    .bind(p_email_val)
    .bind(kind_set)
    .bind(kind_val)
    .bind(bg_light_set)
    .bind(bg_light_val)
    .bind(bg_dark_set)
    .bind(bg_dark_val)
    .bind(ink_light_set)
    .bind(ink_light_val)
    .bind(ink_dark_set)
    .bind(ink_dark_val)
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_BRANDING] failed to update branding");
        ApiError::Db(e)
    })?;

    // The logo itself is never logged -- it is a quarter-megabyte of base64.
    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "account_admin",
            event_type: "branding.updated",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: None,
            actor_role: Some(&claims.role),
            message: "Host branding updated",
            details: Some(serde_json::json!({
                "product_name_changed": name_set,
                "welcome_line_changed": welcome_set,
                "accent_changed": accent_set,
                "sidebar_changed": sidebar_set,
                "highlight_changed": highlight_set,
                "icon_changed": icon_set,
                "logo_changed": logo_set,
                "banner_headline_changed": headline_set,
                "banner_image_changed": banner_img_set,
                "privacy_org_name_changed": p_org_set,
                "privacy_org_address_changed": p_addr_set,
                "privacy_contact_name_changed": p_cname_set,
                "privacy_contact_email_changed": p_email_set,
                "logo_kind_changed": kind_set,
                "icon_bg_light_changed": bg_light_set,
                "icon_bg_dark_changed": bg_dark_set,
                "icon_ink_light_changed": ink_light_set,
                "icon_ink_dark_changed": ink_dark_set,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(load(pool.get_ref()).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    fn icon_data_url() -> String {
        let img = image::RgbaImage::from_fn(40, 40, |x, y| {
            let inside = (10..30).contains(&x) && (10..30).contains(&y);
            image::Rgba([255, 255, 255, if inside { 255 } else { 0 }])
        });
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(png)
        )
    }

    fn row(kind: &str, light: Option<&str>, dark: Option<&str>) -> LogoRow {
        LogoRow {
            logo_kind: kind.into(),
            logo_data_url: Some(icon_data_url()),
            accent_color: Some("#1f6f78".into()),
            icon_bg_light: light.map(String::from),
            icon_bg_dark: dark.map(String::from),
            ..Default::default()
        }
    }

    fn corner(png: &[u8]) -> [u8; 3] {
        let px = image::load_from_memory(png).unwrap().to_rgba8();
        let p = px.get_pixel(1, 1).0;
        [p[0], p[1], p[2]]
    }

    fn centre(png: &[u8]) -> [u8; 3] {
        let px = image::load_from_memory(png).unwrap().to_rgba8();
        let p = px.get_pixel(256, 256).0;
        [p[0], p[1], p[2]]
    }

    #[test]
    fn the_logo_uses_the_ink_chosen_for_the_mode() {
        let mut r = row("icon", Some("white"), Some("black"));
        r.icon_ink_light = Some("accent".into());
        r.icon_ink_dark = Some("white".into());
        let (_, light) = served_logo(&r, ThemeMode::Light).unwrap();
        assert_eq!(corner(&light), [255, 255, 255]);
        assert_eq!(centre(&light), [0x1f, 0x6f, 0x78]);
        let (_, dark) = served_logo(&r, ThemeMode::Dark).unwrap();
        assert_eq!(corner(&dark), [0, 0, 0]);
        assert_eq!(centre(&dark), [255, 255, 255]);
    }

    #[test]
    fn an_image_logo_is_served_as_uploaded() {
        let (mime, bytes) = served_logo(&row("image", None, None), ThemeMode::Light).unwrap();
        let (stored_mime, stored) = decode_data_url(&icon_data_url()).unwrap();
        assert_eq!((mime, bytes), (stored_mime, stored));
    }

    #[test]
    fn an_icon_is_served_rendered_on_the_light_tile_by_default() {
        let (mime, bytes) =
            served_logo(&row("icon", None, Some("black")), ThemeMode::Light).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(corner(&bytes), [0x1f, 0x6f, 0x78]);
    }

    #[test]
    fn the_dark_mode_tile_uses_the_dark_token() {
        let (_, bytes) =
            served_logo(&row("icon", Some("white"), Some("black")), ThemeMode::Dark).unwrap();
        assert_eq!(corner(&bytes), [0, 0, 0]);
    }

    #[test]
    fn no_logo_means_nothing_to_serve() {
        let mut r = row("icon", None, None);
        r.logo_data_url = None;
        assert!(served_logo(&r, ThemeMode::Light).is_none());
    }
}
