//! Server-side publishing of the proprietary kind-30778 "org directory" event — a
//! **maintainer-signed** ("this npub is a legitimate MoreInLaw Host") announcement, completing
//! the two-tier signing model described in `webrtc/docs/badges/lawyer-badge-architecture.md`
//! (per-lawyer badges are Host-signed, kind 30777; this directory entry is maintainer-signed).
//!
//! Lets a verifier chain: directory event (maintainer pubkey, `d = HOST_ORG_SLUG`) -> `p` tag ->
//! this Host's operator pubkey -> that Host's kind-30777 lawyer badges.
//!
//! Same trigger/error-surfacing model as the kind-30000 host-group roster
//! (`nostr_roster.rs`): admin-triggered via `POST /superadmin/host_group/directory/republish`,
//! failures returned as `ApiError` rather than merely logged.

use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::error;

use super::nostr_keys::{host_operator_keys, maintainer_keys};
use crate::components::errors::ApiError;

/// Proprietary, addressable (30000-39999) — see the module doc.
pub const ORG_DIRECTORY_KIND: u16 = 30778;

/// NIP-51-style set of organizations this Host lists on its landing page; Host-signed.
pub const ORG_LIST_KIND: u16 = 30779;
pub const ORG_LIST_D: &str = "organizations";
pub const MAX_LISTED_ORGS: usize = 100;

fn relays_from_env() -> Vec<String> {
    std::env::var("HOST_BADGE_RELAYS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn env_set(key: &str) -> bool {
    std::env::var(key).is_ok_and(|v| !v.trim().is_empty())
}

/// True when everything the directory entry needs is configured, so a caller can publish
/// opportunistically without treating a missing setup as a failure.
pub fn directory_configured() -> bool {
    maintainer_keys().is_some()
        && host_operator_keys().is_some()
        && env_set("HOST_ORG_SLUG")
        && env_set("HOST_ORG_NAME")
        && env_set("HOST_ORG_URL")
        && !relays_from_env().is_empty()
}

/// Name, welcome line and logo presence from `host_branding`; a failed read just falls back
/// to the env identity rather than blocking the publish.
async fn branding_identity(pool: &PgPool) -> (Option<String>, Option<String>, bool) {
    let row: Result<Option<(Option<String>, Option<String>, bool)>, _> = sqlx::query_as(
        "SELECT product_name, welcome_line, logo_data_url IS NOT NULL
           FROM host_branding WHERE id = 1",
    )
    .fetch_optional(pool)
    .await;
    match row {
        Ok(Some(r)) => r,
        Ok(None) => (None, None, false),
        Err(e) => {
            error!(error = ?e, "[HOST_ORG_DIRECTORY] failed to read branding");
            (None, None, false)
        }
    }
}

/// Builds, signs (with the maintainer key), and publishes the kind-30778 org directory event,
/// then records the result in `host_org_directory_state`. Returns the published event id.
///
/// Returns `ApiError::Internal` if the maintainer key, Host operator key, org identity env vars,
/// or relay list aren't configured, or if signing/publishing fails.
pub async fn publish_host_org_directory(
    pool: &PgPool,
    actor_user_id: i32,
) -> Result<String, ApiError> {
    let maintainer = maintainer_keys().ok_or_else(|| {
        ApiError::Internal(
            "Maintainer key is not configured (AUTODRAFTER_SECRET unset or invalid).".to_string(),
        )
    })?;

    let host_keys = host_operator_keys().ok_or_else(|| {
        ApiError::Internal(
            "Host operator key is not configured (HOST_OPERATOR_NSEC unset or invalid)."
                .to_string(),
        )
    })?;

    let slug = require_env("HOST_ORG_SLUG")?;
    let env_name = require_env("HOST_ORG_NAME")?;
    let url = require_env("HOST_ORG_URL")?;
    let (branded_name, about, has_logo) = branding_identity(pool).await;
    let name = branded_name.unwrap_or(env_name);
    let picture = has_logo.then(|| format!("{}/api/host_branding/logo", url.trim_end_matches('/')));

    let relays = relays_from_env();
    if relays.is_empty() {
        return Err(ApiError::Internal(
            "HOST_BADGE_RELAYS is not configured — nowhere to publish the org directory entry."
                .to_string(),
        ));
    }

    let name_tag = Tag::parse(&["name", &name]).map_err(|e| {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build name tag");
        ApiError::Internal("Failed to build the org directory event.".to_string())
    })?;
    let url_tag = Tag::parse(&["url", &url]).map_err(|e| {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build url tag");
        ApiError::Internal("Failed to build the org directory event.".to_string())
    })?;

    let mut tags = vec![
        Tag::identifier(slug.clone()), // ["d", <org slug>] — one slot per org
        // ["p", <Host operator pubkey>] — links to the badges this Host signs
        Tag::public_key(host_keys.public_key()),
        name_tag,
        url_tag,
    ];
    let mut content = serde_json::json!({ "name": name, "url": url });
    for (key, value) in [("about", &about), ("picture", &picture)] {
        if let Some(v) = value {
            let tag = Tag::parse(&[key, v]).map_err(|e| {
                error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build {key} tag");
                ApiError::Internal("Failed to build the org directory event.".to_string())
            })?;
            tags.push(tag);
            content[key] = serde_json::Value::String(v.clone());
        }
    }
    let content = content.to_string();

    let event = EventBuilder::new(Kind::Custom(ORG_DIRECTORY_KIND), content, tags)
        .to_event(&maintainer)
        .map_err(|e| {
            error!(error = %e, "[HOST_ORG_DIRECTORY] failed to build/sign directory event");
            ApiError::Internal("Failed to build the org directory event.".to_string())
        })?;
    let event_id_hex = event.id.to_hex();

    let client = Client::new(maintainer.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            tracing::warn!(relay = %relay, error = %e, "[HOST_ORG_DIRECTORY] failed to add relay");
        }
    }
    client.connect().await;
    let publish_result = client.send_event(event).await;
    client.disconnect().await.ok();

    if let Err(e) = publish_result {
        error!(error = %e, "[HOST_ORG_DIRECTORY] failed to publish directory event to relays");
        return Err(ApiError::Internal(
            "Failed to publish the org directory entry to relays.".to_string(),
        ));
    }

    sqlx::query!(
        "UPDATE host_org_directory_state
         SET last_event_id = $1, last_published_at = NOW(), updated_by_user_id = $2
         WHERE id = 1",
        event_id_hex,
        actor_user_id,
    )
    .execute(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[HOST_ORG_DIRECTORY] failed to update directory state");
        ApiError::Db(e)
    })?;

    Ok(event_id_hex)
}

fn require_env(key: &str) -> Result<String, ApiError> {
    match std::env::var(key) {
        Ok(v) if !v.trim().is_empty() => Ok(v),
        _ => Err(ApiError::Internal(format!(
            "{key} is not configured — required to publish the org directory entry."
        ))),
    }
}

/// A listed org coordinate is `30778:<maintainer pubkey hex>:<slug>`.
pub fn org_coordinate(maintainer_hex: &str, slug: &str) -> String {
    format!("{ORG_DIRECTORY_KIND}:{maintainer_hex}:{slug}")
}

/// Why a submitted org list was refused; `code` is the machine slug for the 400 response.
#[derive(Debug, PartialEq, Eq)]
pub struct OrgListError {
    pub code: &'static str,
    pub message: String,
}

fn valid_slug(slug: &str) -> bool {
    (1..=64).contains(&slug.len())
        && slug
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_' | '.'))
}

/// Checks each coordinate against this maintainer and drops duplicates, keeping first-seen
/// order. Pure so the rules are testable without keys or a database.
pub fn normalize_org_coordinates(
    input: &[String],
    maintainer_hex: &str,
) -> Result<Vec<String>, OrgListError> {
    let prefix = format!(
        "{ORG_DIRECTORY_KIND}:{}:",
        maintainer_hex.to_ascii_lowercase()
    );
    let mut out: Vec<String> = Vec::with_capacity(input.len());
    for raw in input {
        let coord = raw.trim();
        // Only the pubkey is case-normalised; the slug must already be lower-case.
        let slug = coord
            .get(..prefix.len())
            .filter(|head| head.eq_ignore_ascii_case(&prefix))
            .map(|_| &coord[prefix.len()..]);
        match slug {
            Some(slug) if valid_slug(slug) => {
                let canonical = format!("{prefix}{slug}");
                if !out.contains(&canonical) {
                    out.push(canonical);
                }
            }
            _ => {
                return Err(OrgListError {
                    code: "INVALID_ORG_COORDINATE",
                    message: format!(
                        "Each listed organization must look like {ORG_DIRECTORY_KIND}:<maintainer pubkey>:<slug>."
                    ),
                })
            }
        }
    }
    if out.len() > MAX_LISTED_ORGS {
        return Err(OrgListError {
            code: "TOO_MANY_ORGS",
            message: format!("At most {MAX_LISTED_ORGS} organizations can be listed."),
        });
    }
    Ok(out)
}

pub struct PublishedOrgList {
    pub event_id: String,
    pub published_at: chrono::DateTime<chrono::Utc>,
}

/// Signs and publishes the kind-30779 list with the Host operator key and records the result.
/// The caller has already saved `listed_orgs`, so a publish failure leaves the save in place.
pub async fn publish_org_list(
    pool: &PgPool,
    listed: &[String],
    actor_user_id: i32,
) -> Result<PublishedOrgList, ApiError> {
    let keys = host_operator_keys().ok_or_else(org_list_not_configured)?;
    let relays = relays_from_env();
    if relays.is_empty() {
        return Err(org_list_not_configured());
    }

    let mut tags = vec![
        Tag::identifier(ORG_LIST_D),
        Tag::parse(&["title", "Organizations"]).map_err(|e| {
            error!(error = %e, "[ORG_LIST] failed to build title tag");
            ApiError::Internal("Failed to build the organization list event.".to_string())
        })?,
    ];
    for coord in listed {
        tags.push(Tag::parse(&["a", coord]).map_err(|e| {
            error!(error = %e, "[ORG_LIST] failed to build a tag");
            ApiError::Internal("Failed to build the organization list event.".to_string())
        })?);
    }

    let event = EventBuilder::new(Kind::Custom(ORG_LIST_KIND), "", tags)
        .to_event(&keys)
        .map_err(|e| {
            error!(error = %e, "[ORG_LIST] failed to build/sign list event");
            ApiError::Internal("Failed to build the organization list event.".to_string())
        })?;
    let event_id = event.id.to_hex();

    let client = Client::new(keys.clone());
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            tracing::warn!(relay = %relay, error = %e, "[ORG_LIST] failed to add relay");
        }
    }
    client.connect().await;
    let result = client.send_event(event).await;
    client.disconnect().await.ok();
    if let Err(e) = result {
        error!(error = %e, "[ORG_LIST] failed to publish list event to relays");
        return Err(ApiError::Internal(
            "Failed to publish the organization list to relays.".to_string(),
        ));
    }

    let published_at: chrono::DateTime<chrono::Utc> = sqlx::query_scalar(
        "UPDATE host_org_directory_state
            SET last_list_event_id = $1, last_list_published_at = NOW(), updated_by_user_id = $2
          WHERE id = 1
        RETURNING last_list_published_at",
    )
    .bind(&event_id)
    .bind(actor_user_id)
    .fetch_one(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, "[ORG_LIST] failed to update list state");
        ApiError::Db(e)
    })?;
    Ok(PublishedOrgList {
        event_id,
        published_at,
    })
}

pub fn org_list_not_configured() -> ApiError {
    ApiError::Coded {
        status: actix_web::http::StatusCode::SERVICE_UNAVAILABLE,
        code: "ORG_LIST_NOT_CONFIGURED",
        message: "Organization list publishing is not configured on this server.".to_string(),
    }
}

/// Maintainer public key (hex), if the maintainer key is configured.
pub fn maintainer_pubkey_hex() -> Option<String> {
    maintainer_keys().map(|k| k.public_key().to_hex())
}

/// Relays the Host publishes to, for the public directory descriptor.
pub fn badge_relays() -> Vec<String> {
    relays_from_env()
}

#[cfg(test)]
mod tests {
    use super::*;

    const M: &str = "ab12cd34ab12cd34ab12cd34ab12cd34ab12cd34ab12cd34ab12cd34ab12cd34";

    fn c(slug: &str) -> String {
        format!("30778:{M}:{slug}")
    }

    #[test]
    fn valid_coordinates_dedupe_in_order() {
        let out = normalize_org_coordinates(&[c("b"), c("a"), c("b")], M).unwrap();
        assert_eq!(out, vec![c("b"), c("a")]);
    }

    #[test]
    fn rejects_wrong_kind_pubkey_or_slug() {
        for bad in [
            format!("30777:{M}:a"),
            format!("30778:{}:a", "00".repeat(32)),
            c(""),
            c("Bad Slug"),
            c("a/b"),
            c(&"a".repeat(65)),
            "nonsense".to_string(),
        ] {
            let err = normalize_org_coordinates(&[bad.clone()], M).unwrap_err();
            assert_eq!(err.code, "INVALID_ORG_COORDINATE", "accepted {bad:?}");
        }
        assert!(normalize_org_coordinates(&[c(&"a".repeat(64))], M).is_ok());
        assert!(normalize_org_coordinates(&[c("a-b_c.d9")], M).is_ok());
    }

    #[test]
    fn caps_the_list_after_dedupe() {
        let many: Vec<String> = (0..101).map(|i| c(&format!("o{i}"))).collect();
        assert_eq!(
            normalize_org_coordinates(&many, M).unwrap_err().code,
            "TOO_MANY_ORGS"
        );
        let hundred: Vec<String> = (0..100).map(|i| c(&format!("o{i}"))).collect();
        assert_eq!(normalize_org_coordinates(&hundred, M).unwrap().len(), 100);
        let mut dupes = hundred.clone();
        dupes.push(c("o0"));
        assert_eq!(normalize_org_coordinates(&dupes, M).unwrap().len(), 100);
    }

    #[test]
    fn pubkey_case_is_normalised() {
        let upper = format!("30778:{}:a", M.to_ascii_uppercase());
        assert_eq!(
            normalize_org_coordinates(&[upper], M).unwrap(),
            vec![c("a")]
        );
    }
}
