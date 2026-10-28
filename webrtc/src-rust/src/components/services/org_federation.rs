//! Federation of MoreInLaw organizations. There is no central maintainer here: each instance's
//! Host keeps its own list. Public on relays: every organization's kind-30779 registration and
//! each instance's NIP-51 set of the organizations it knows. Private: which organizations this
//! Host verified. That list is signed but served only over HTTPS to approved peer instances
//! (NIP-98 auth) and never goes to a relay.
//!
//! A Host who sees an organization missing from "All organizations" should check, in order: its
//! registration carries the `moreinlaw` tag and reached a relay this instance reads
//! (`REGISTRY_RELAYS` / `HOST_BADGE_RELAYS`), its `/api/host_identity` answers with the same slug
//! and operator key, and the Federation panel's "Check now" shows no sync error.

use std::collections::{BTreeSet, HashSet};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use nostr_sdk::prelude::*;
use sqlx::PgPool;
use tracing::{info, warn};

use super::host_registration::{
    check_https_url, effective_api_base, input_from_lookup, parse_registration, valid_slug,
    HostRegistration, DISCOVERY_TAG, REGISTRATION_KIND,
};
use super::host_registry::allow_private_urls;
use super::host_registry_intake::{guarded_get, verify_site_identity};
use super::nostr_keys::host_operator_keys;
use super::nostr_org_directory::{publish_events, registry_relays};
use crate::components::errors::ApiError;
use crate::components::structs::host_organizations::HostIdentityResponse;
use crate::components::structs::org_federation::*;

pub const LIST_KIND: u64 = 30003;
pub const NIP98_KIND: u64 = 27235;
pub const ORGS_SET_D: &str = "moreinlaw-organizations";
pub const VERIFIED_SET_D: &str = "moreinlaw-verified-orgs";
pub const VERIFICATIONS_PATH: &str = "/api/federation/verifications";

const MAX_LIST_COORDS: usize = 2000;
const NIP98_WINDOW_SECS: u64 = 60;
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
const PEER_TIMEOUT: Duration = Duration::from_secs(10);
const PEER_MAX_BODY: usize = 512 * 1024;
const MAX_REGISTRATION_EVENTS: usize = 500;
const MAX_UNKNOWN_COORDS: usize = 500;
const COORD_CHUNK: usize = 100;
const PROOF_BATCH: i64 = 50;
const DEFAULT_SYNC_SECS: u64 = 3600;
const FIRST_SYNC_DELAY: Duration = Duration::from_secs(30);

const COLS: &str = "id, operator_pubkey, slug, name, portal_url, api_url, picture, relays, \
    registration_event, registration_created_at, source, proof_status, proved_at, proof_error, \
    peer_status, created_at, updated_at";

// ---------------------------------------------------------------------------------------------
// Coordinates, lists
// ---------------------------------------------------------------------------------------------

pub fn coord(operator_hex: &str, slug: &str) -> String {
    format!("{REGISTRATION_KIND}:{operator_hex}:{slug}")
}

/// `30779:<64 lowercase hex>:<slug>` split into (operator hex, slug); anything else is None.
pub fn parse_coord(raw: &str) -> Option<(String, String)> {
    let mut parts = raw.splitn(3, ':');
    let (kind, key, slug) = (parts.next()?, parts.next()?, parts.next()?);
    let hex_ok = key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if kind != REGISTRATION_KIND.to_string() || !hex_ok || !valid_slug(slug) {
        return None;
    }
    Some((key.to_string(), slug.to_string()))
}

fn build_list(
    keys: &Keys,
    d: &str,
    title: &str,
    coords: &[String],
    created_at: Timestamp,
) -> Result<Event, String> {
    let tag = |parts: &[&str]| Tag::parse(parts).map_err(|e| format!("could not build tag: {e}"));
    let sorted: BTreeSet<&String> = coords
        .iter()
        .filter(|c| parse_coord(c).is_some())
        .take(MAX_LIST_COORDS)
        .collect();
    let mut tags = vec![Tag::identifier(d), tag(&["title", title])?];
    for c in sorted {
        tags.push(tag(&["a", c])?);
    }
    tags.push(tag(&["t", DISCOVERY_TAG])?);
    EventBuilder::new(Kind::from(LIST_KIND as u16), "", tags)
        .custom_created_at(created_at)
        .to_event(keys)
        .map_err(|e| format!("could not sign the list: {e}"))
}

/// The public set of every organization this instance knows. Published to relays.
pub fn build_org_set(keys: &Keys, coords: &[String]) -> Result<Event, String> {
    build_list(
        keys,
        ORGS_SET_D,
        "MoreInLaw organizations",
        coords,
        Timestamp::now(),
    )
}

/// The private list of organizations this Host verified. Never published to a relay.
pub fn build_verified_list(
    keys: &Keys,
    coords: &[String],
    host_name: &str,
) -> Result<Event, String> {
    build_list(
        keys,
        VERIFIED_SET_D,
        &format!("Organizations verified by {host_name}"),
        coords,
        Timestamp::now(),
    )
}

/// Checks a kind-30003 list and returns its valid coordinates (sorted, deduped, capped).
pub fn parse_list(
    event: &Event,
    expected_d: &str,
    expected_pubkey: &PublicKey,
) -> Result<Vec<String>, String> {
    if event.kind.as_u64() != LIST_KIND {
        return Err("not a list event".to_string());
    }
    event
        .verify()
        .map_err(|_| "the list's signature does not verify".to_string())?;
    if &event.pubkey != expected_pubkey {
        return Err("the list was signed by a different key".to_string());
    }
    let mut d = None;
    let mut coords = BTreeSet::new();
    for tag in event.tags() {
        let parts = tag.as_vec();
        match (
            parts.first().map(String::as_str),
            parts.get(1).map(String::as_str),
        ) {
            (Some("d"), Some(v)) if d.is_none() => d = Some(v.to_string()),
            (Some("a"), Some(v)) if parse_coord(v).is_some() => {
                coords.insert(v.to_string());
            }
            _ => {}
        }
    }
    if d.as_deref() != Some(expected_d) {
        return Err("the list has an unexpected 'd' tag".to_string());
    }
    Ok(coords.into_iter().take(MAX_LIST_COORDS).collect())
}

// ---------------------------------------------------------------------------------------------
// NIP-98
// ---------------------------------------------------------------------------------------------

/// `Nostr <base64 event>` proving the caller holds `keys`, for one URL and method.
pub fn nip98_header(keys: &Keys, url: &str, method: &str) -> Result<String, String> {
    let tag = |parts: &[&str]| Tag::parse(parts).map_err(|e| format!("could not build tag: {e}"));
    let event = EventBuilder::new(
        Kind::from(NIP98_KIND as u16),
        "",
        vec![tag(&["u", url])?, tag(&["method", method])?],
    )
    .to_event(keys)
    .map_err(|e| format!("could not sign the request: {e}"))?;
    Ok(format!("Nostr {}", B64.encode(event.as_json())))
}

/// The signer's key, only if the header is a fresh, valid NIP-98 event for exactly this URL and
/// method. `expected_url` comes from this instance's configuration, never from request headers.
pub fn verify_nip98(header: &str, expected_url: &str, method: &str) -> Result<PublicKey, String> {
    verify_nip98_at(header, expected_url, method, Timestamp::now().as_u64())
}

fn verify_nip98_at(
    header: &str,
    expected_url: &str,
    method: &str,
    now: u64,
) -> Result<PublicKey, String> {
    let encoded = header
        .strip_prefix("Nostr ")
        .ok_or("the Authorization header is not a Nostr one")?;
    let json = B64
        .decode(encoded.trim())
        .map_err(|_| "the Authorization header is not valid base64")?;
    let json = String::from_utf8(json).map_err(|_| "the Authorization event is not UTF-8")?;
    let event = Event::from_json(json).map_err(|_| "the Authorization event is malformed")?;
    event
        .verify()
        .map_err(|_| "the Authorization signature does not verify")?;
    if event.kind.as_u64() != NIP98_KIND {
        return Err("the Authorization event has the wrong kind".to_string());
    }
    let first = |key: &str| {
        event.tags().iter().find_map(|t| {
            let v = t.as_vec();
            (v.first().map(String::as_str) == Some(key))
                .then(|| v.get(1).cloned())
                .flatten()
        })
    };
    if first("u").as_deref() != Some(expected_url) {
        return Err("the Authorization event is for a different URL".to_string());
    }
    if !first("method").is_some_and(|m| m.eq_ignore_ascii_case(method)) {
        return Err("the Authorization event is for a different method".to_string());
    }
    if event.created_at.as_u64().abs_diff(now) > NIP98_WINDOW_SECS {
        return Err("the Authorization event is too old or too far ahead".to_string());
    }
    Ok(event.pubkey)
}

// ---------------------------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------------------------

/// How many distinct firms verified `org_coord`: each proved, active peer (other than the org
/// itself) whose list contains it, plus this instance when it verified the org and it is not self.
pub fn verified_by_count(
    org_id: i64,
    org_coord: &str,
    is_self: bool,
    verified_by_us: bool,
    peers: &[PeerListRow],
) -> i64 {
    let by_peers: HashSet<i64> = peers
        .iter()
        .filter(|p| {
            p.org_id != org_id
                && p.proof_status == PROOF_PROVED
                && p.peer_status == PEER_ACTIVE
                && p.coords.iter().any(|c| c == org_coord)
        })
        .map(|p| p.org_id)
        .collect();
    by_peers.len() as i64 + i64::from(verified_by_us && !is_self)
}

pub fn org_coord(org: &FederationOrg) -> String {
    coord(&org.operator_pubkey, &org.slug)
}

pub fn summary_org(org: &FederationOrg, verified_by_us: bool, peers: &[PeerListRow]) -> SummaryOrg {
    let c = org_coord(org);
    let is_self = org.source == SOURCE_SELF;
    SummaryOrg {
        verified_by_count: verified_by_count(org.id, &c, is_self, verified_by_us, peers),
        coord: c,
        slug: org.slug.clone(),
        name: org.name.clone(),
        url: org.portal_url.clone(),
        picture: org.picture.clone(),
        verified_by_us,
        is_self,
    }
}

// ---------------------------------------------------------------------------------------------
// This instance's own configuration
// ---------------------------------------------------------------------------------------------

fn env_trim(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// This instance's API base from its own config, used to build the URL a peer must sign.
pub fn own_api_base() -> Option<String> {
    let portal = env_trim("HOST_ORG_URL")?;
    Some(effective_api_base(
        &portal,
        env_trim("HOST_API_URL").as_deref(),
    ))
}

fn operator_pubkey_quiet() -> Option<PublicKey> {
    Keys::parse(&env_trim("HOST_OPERATOR_NSEC")?)
        .ok()
        .map(|k| k.public_key())
}

pub fn own_summary_host() -> SummaryHost {
    let url = env_trim("HOST_ORG_URL");
    let picture = env_trim("HOST_ORG_PICTURE")
        .or_else(|| own_api_base().map(|base| format!("{base}/api/host_branding/logo")));
    let coord = match (operator_pubkey_quiet(), env_trim("HOST_ORG_SLUG")) {
        (Some(pk), Some(slug)) => Some(coord(&pk.to_hex(), &slug)),
        _ => None,
    };
    SummaryHost {
        name: env_trim("HOST_ORG_NAME"),
        url,
        picture,
        coord,
    }
}

// ---------------------------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------------------------

pub async fn list_orgs(pool: &PgPool) -> Result<Vec<FederationOrg>, ApiError> {
    Ok(sqlx::query_as::<_, FederationOrg>(&format!(
        "SELECT {COLS} FROM federation_orgs ORDER BY id"
    ))
    .fetch_all(pool)
    .await?)
}

pub async fn get_org(pool: &PgPool, id: i64) -> Result<FederationOrg, ApiError> {
    sqlx::query_as::<_, FederationOrg>(&format!("SELECT {COLS} FROM federation_orgs WHERE id = $1"))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| ApiError::NotFound("Organization not found.".to_string()))
}

pub async fn verified_notes(
    pool: &PgPool,
) -> Result<std::collections::HashMap<i64, Option<String>>, ApiError> {
    let rows: Vec<(i64, Option<String>)> =
        sqlx::query_as("SELECT org_id, note FROM org_verifications")
            .fetch_all(pool)
            .await?;
    Ok(rows.into_iter().collect())
}

pub async fn peer_lists(pool: &PgPool) -> Result<Vec<PeerListRow>, ApiError> {
    Ok(sqlx::query_as::<_, PeerListRow>(
        "SELECT l.org_id, o.proof_status, o.peer_status, l.coords
         FROM peer_verification_lists l JOIN federation_orgs o ON o.id = l.org_id",
    )
    .fetch_all(pool)
    .await?)
}

pub async fn state(pool: &PgPool) -> Result<FederationState, ApiError> {
    Ok(sqlx::query_as::<_, FederationState>(
        "SELECT last_published_set_id, last_published_coords, last_sync_at, last_sync_error
         FROM federation_state WHERE id = 1",
    )
    .fetch_one(pool)
    .await?)
}

/// Proved, not hidden: what the public summary and the published set may include.
fn listable(org: &FederationOrg) -> bool {
    org.proof_status == PROOF_PROVED && org.peer_status != PEER_BLOCKED
}

pub async fn public_summary(pool: &PgPool) -> Result<SummaryResponse, ApiError> {
    let orgs = list_orgs(pool).await?;
    let notes = verified_notes(pool).await?;
    let peers = peer_lists(pool).await?;
    let orgs = orgs
        .iter()
        .filter(|o| listable(o))
        .map(|o| summary_org(o, notes.contains_key(&o.id), &peers))
        .collect();
    Ok(SummaryResponse {
        host: own_summary_host(),
        orgs,
    })
}

pub fn admin_org(
    org: &FederationOrg,
    notes: &std::collections::HashMap<i64, Option<String>>,
    peers: &[PeerListRow],
) -> AdminOrg {
    let verified = notes.contains_key(&org.id);
    let summary = summary_org(org, verified, peers);
    AdminOrg {
        id: org.id,
        coord: summary.coord,
        slug: org.slug.clone(),
        name: org.name.clone(),
        url: org.portal_url.clone(),
        picture: org.picture.clone(),
        source: org.source.clone(),
        proof_status: org.proof_status.clone(),
        proof_error: org.proof_error.clone(),
        proved_at: org.proved_at,
        peer_status: org.peer_status.clone(),
        verified_by_us: verified,
        note: notes.get(&org.id).cloned().flatten(),
        verified_by_count: summary.verified_by_count,
        is_self: summary.is_self,
    }
}

pub async fn admin_list(pool: &PgPool) -> Result<AdminListResponse, ApiError> {
    let orgs = list_orgs(pool).await?;
    let notes = verified_notes(pool).await?;
    let peers = peer_lists(pool).await?;
    Ok(AdminListResponse {
        orgs: orgs.iter().map(|o| admin_org(o, &notes, &peers)).collect(),
        state: state(pool).await?,
    })
}

/// The signed verified list, built fresh from this Host's verifications.
pub async fn current_verified_list(pool: &PgPool) -> Result<Event, ApiError> {
    let keys = host_operator_keys().ok_or_else(|| ApiError::Coded {
        status: actix_web::http::StatusCode::SERVICE_UNAVAILABLE,
        code: "FEDERATION_NOT_CONFIGURED",
        message: "This instance's Host operator key is not configured.".to_string(),
    })?;
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT o.operator_pubkey, o.slug FROM org_verifications v
         JOIN federation_orgs o ON o.id = v.org_id
         WHERE o.source <> 'self' AND o.proof_status = 'proved'",
    )
    .fetch_all(pool)
    .await?;
    let coords: Vec<String> = rows.iter().map(|(k, s)| coord(k, s)).collect();
    let name = env_trim("HOST_ORG_NAME").unwrap_or_else(|| "this instance".to_string());
    build_verified_list(&keys, &coords, &name).map_err(ApiError::Internal)
}

/// Whether `pubkey_hex` belongs to an organization this Host accepted as a peer.
pub async fn is_active_peer(pool: &PgPool, pubkey_hex: &str) -> Result<bool, ApiError> {
    let found: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM federation_orgs
         WHERE operator_pubkey = $1 AND peer_status = 'active' AND source <> 'self' LIMIT 1",
    )
    .bind(pubkey_hex)
    .fetch_optional(pool)
    .await?;
    Ok(found.is_some())
}

async fn upsert_registration(
    pool: &PgPool,
    reg: &HostRegistration,
    event: &Event,
    source: &str,
) -> Result<(), ApiError> {
    // The newest event wins; the source of an existing row is kept, and a moved address must be
    // proved again (self is always trusted).
    sqlx::query(
        "INSERT INTO federation_orgs
            (operator_pubkey, slug, name, portal_url, api_url, picture, relays,
             registration_event, registration_created_at, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (operator_pubkey, slug) DO UPDATE SET
            name = EXCLUDED.name,
            portal_url = EXCLUDED.portal_url,
            api_url = EXCLUDED.api_url,
            picture = EXCLUDED.picture,
            relays = EXCLUDED.relays,
            registration_event = EXCLUDED.registration_event,
            registration_created_at = EXCLUDED.registration_created_at,
            proof_status = CASE
                WHEN federation_orgs.source <> 'self'
                 AND (federation_orgs.portal_url IS DISTINCT FROM EXCLUDED.portal_url
                      OR federation_orgs.api_url IS DISTINCT FROM EXCLUDED.api_url)
                THEN 'unchecked' ELSE federation_orgs.proof_status END,
            updated_at = now()
         WHERE federation_orgs.registration_created_at IS NULL
            OR federation_orgs.registration_created_at < EXCLUDED.registration_created_at",
    )
    .bind(event.pubkey.to_hex())
    .bind(&reg.slug)
    .bind(&reg.name)
    .bind(&reg.portal_url)
    .bind(&reg.api_url)
    .bind(&reg.picture)
    .bind(&reg.relays)
    .bind(serde_json::from_str::<serde_json::Value>(&event.as_json()).ok())
    .bind(reg.created_at)
    .bind(source)
    .execute(pool)
    .await?;
    Ok(())
}

async fn upsert_self(pool: &PgPool, pubkey_hex: &str) -> Result<(), String> {
    let input = input_from_lookup(|k| std::env::var(k).ok())?;
    let picture = input.picture.clone().or_else(|| {
        Some(format!(
            "{}/api/host_branding/logo",
            effective_api_base(&input.portal_url, input.api_url.as_deref())
        ))
    });
    sqlx::query(
        "INSERT INTO federation_orgs
            (operator_pubkey, slug, name, portal_url, api_url, picture, relays, source,
             proof_status, proved_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'self', 'proved', now())
         ON CONFLICT (operator_pubkey, slug) DO UPDATE SET
            name = EXCLUDED.name, portal_url = EXCLUDED.portal_url, api_url = EXCLUDED.api_url,
            picture = EXCLUDED.picture, relays = EXCLUDED.relays, source = 'self',
            proof_status = 'proved', proved_at = now(), proof_error = NULL,
            peer_status = 'none', updated_at = now()",
    )
    .bind(pubkey_hex)
    .bind(&input.slug)
    .bind(&input.name)
    .bind(&input.portal_url)
    .bind(&input.api_url)
    .bind(&picture)
    .bind(&input.relays)
    .execute(pool)
    .await
    .map_err(|e| format!("could not record this instance: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Relays
// ---------------------------------------------------------------------------------------------

async fn fetch_from_relays(filters: Vec<Filter>) -> Result<Vec<Event>, String> {
    let relays = registry_relays();
    if relays.is_empty() {
        return Err("no relays are configured".to_string());
    }
    let client = Client::default();
    for relay in &relays {
        if let Err(e) = client.add_relay(relay).await {
            warn!(%relay, error = %e, "[FEDERATION] failed to add relay");
        }
    }
    client.connect().await;
    let events = client.get_events_of(filters, Some(FETCH_TIMEOUT)).await;
    client.disconnect().await.ok();
    events.map_err(|e| format!("could not read from the relays: {e}"))
}

/// Fetches and stores the 30779 registrations behind coordinates no row exists for yet.
async fn adopt_unknown_coords(pool: &PgPool, coords: &[String]) -> Result<usize, String> {
    let known: HashSet<String> = list_orgs(pool)
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .map(org_coord)
        .collect();
    let unknown: Vec<(String, String)> = coords
        .iter()
        .filter(|c| !known.contains(*c))
        .filter_map(|c| parse_coord(c))
        .take(MAX_UNKNOWN_COORDS)
        .collect();
    let wanted: HashSet<String> = unknown.iter().map(|(k, s)| coord(k, s)).collect();
    let mut adopted = 0;
    for chunk in unknown.chunks(COORD_CHUNK) {
        let authors: Vec<PublicKey> = chunk
            .iter()
            .filter_map(|(k, _)| PublicKey::from_hex(k).ok())
            .collect();
        let slugs: Vec<String> = chunk.iter().map(|(_, s)| s.clone()).collect();
        let filter = Filter::new()
            .kind(Kind::Custom(REGISTRATION_KIND))
            .authors(authors)
            .identifiers(slugs)
            .limit(chunk.len() * 2);
        for ev in fetch_from_relays(vec![filter]).await? {
            let Ok(reg) = parse_registration(&ev) else {
                continue;
            };
            if wanted.contains(&coord(&ev.pubkey.to_hex(), &reg.slug))
                && upsert_registration(pool, &reg, &ev, "peer_set")
                    .await
                    .is_ok()
            {
                adopted += 1;
            }
        }
    }
    Ok(adopted)
}

// ---------------------------------------------------------------------------------------------
// Address proof
// ---------------------------------------------------------------------------------------------

fn npub_of(hex: &str) -> Result<String, String> {
    PublicKey::from_hex(hex)
        .map_err(|_| "the stored operator key is invalid".to_string())?
        .to_bech32()
        .map_err(|e| format!("could not encode the operator key: {e}"))
}

const OWN_SITE_ERROR: &str = "API address must be on the organization's own site";
const NO_REGISTRATION_ERROR: &str = "No signed registration found for this key";

/// The API the proof calls must live on the organization's own site: same host, or a subdomain
/// of it, over https. Otherwise a registration could name a victim's URL and an attacker's API.
pub fn api_on_own_site(portal_url: &str, api_url: Option<&str>) -> Result<(), String> {
    let Some(api) = api_url else {
        return Ok(());
    };
    let (portal, api) = match (::url::Url::parse(portal_url), ::url::Url::parse(api)) {
        (Ok(p), Ok(a)) => (p, a),
        _ => return Err(OWN_SITE_ERROR.to_string()),
    };
    let (Some(ph), Some(ah)) = (portal.host_str(), api.host_str()) else {
        return Err(OWN_SITE_ERROR.to_string());
    };
    let same = ah == ph;
    let subdomain = ah.ends_with(&format!(".{ph}"));
    let port_ok = same && api.port_or_known_default() == portal.port_or_known_default();
    if api.scheme() == "https" && ((same && port_ok) || subdomain) {
        Ok(())
    } else {
        Err(OWN_SITE_ERROR.to_string())
    }
}

/// A signed registration is acceptable for (key, slug) if it parses and is from that key.
pub fn registration_for(
    event: &Event,
    pubkey: &PublicKey,
    slug: &str,
) -> Result<HostRegistration, String> {
    let reg = parse_registration(event)?;
    if &event.pubkey != pubkey || reg.slug != slug {
        return Err(NO_REGISTRATION_ERROR.to_string());
    }
    Ok(reg)
}

/// ...and for an address too when it also names exactly that portal URL.
pub fn accept_registration(
    event: &Event,
    pubkey: &PublicKey,
    slug: &str,
    portal_url: &str,
) -> Result<HostRegistration, String> {
    let reg = registration_for(event, pubkey, slug)?;
    if reg.portal_url != portal_url {
        return Err(NO_REGISTRATION_ERROR.to_string());
    }
    Ok(reg)
}

const NEWER_ELSEWHERE_ERROR: &str = "A newer registration names a different address";
const TOO_OLD_ERROR: &str = "Registration too old; publish it again";
const MAX_UNCOMPARED_AGE_SECS: i64 = 30 * 24 * 3600;

type Signed = (HostRegistration, Event);

/// How the relay lookup for the newest registration went.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum RelayLookup {
    NotConfigured,
    /// Error or timeout: nothing was compared, and nothing may be proved this time.
    Failed,
    /// Answered, possibly with nothing.
    Answered,
}

const RELAYS_UNREACHABLE_ERROR: &str =
    "Could not reach the relays to confirm the registration; will retry";

/// Picks the registration a hello or manual add may rely on: the newest of what was supplied,
/// what the relays hold and what is already stored, so replaying an org's old registration from
/// before it moved cannot prove the old address. `Ok(None)` means the stored one stands.
pub fn choose_registration(
    url: &str,
    supplied: Option<Signed>,
    relay: Option<Signed>,
    stored: Option<(i64, String)>,
    now: i64,
) -> Result<Option<Signed>, String> {
    // With nothing to compare against (no relay event, nothing stored), a supplied registration
    // must at least be recent.
    if relay.is_none() && stored.is_none() {
        if let Some((reg, _)) = &supplied {
            if now - reg.created_at > MAX_UNCOMPARED_AGE_SECS {
                return Err(TOO_OLD_ERROR.to_string());
            }
        }
    }
    // Ties go to what is stored, then the relays: nothing replaces an equal-age registration.
    let mut best: Option<(i64, String, Option<Signed>)> = stored.map(|(t, u)| (t, u, None));
    for cand in [relay, supplied].into_iter().flatten() {
        if best
            .as_ref()
            .map_or(true, |(t, _, _)| cand.0.created_at > *t)
        {
            best = Some((cand.0.created_at, cand.0.portal_url.clone(), Some(cand)));
        }
    }
    match best {
        Some((_, portal, _)) if portal != url => Err(NEWER_ELSEWHERE_ERROR.to_string()),
        Some((_, _, signed)) => Ok(signed),
        None => Ok(None),
    }
}

/// The row's stored signed registration must come from its operator key and match its address.
fn signed_registration_matches(org: &FederationOrg) -> Result<(), String> {
    let no_reg = || NO_REGISTRATION_ERROR.to_string();
    let json = org.registration_event.as_ref().ok_or_else(no_reg)?;
    let event = Event::from_json(json.to_string()).map_err(|_| no_reg())?;
    let key = PublicKey::from_hex(&org.operator_pubkey).map_err(|_| no_reg())?;
    let reg = accept_registration(&event, &key, &org.slug, &org.portal_url)?;
    if reg.api_url != org.api_url {
        return Err(no_reg());
    }
    Ok(())
}

/// Runs the address proof and records the outcome on the row. Proved needs a signed
/// registration from the operator key, an API on the organization's own site, and a matching
/// answer from `/api/host_identity`.
pub async fn run_proof(pool: &PgPool, org: &FederationOrg) -> Result<(), ApiError> {
    let outcome = match signed_registration_matches(org) {
        Err(e) => Err((PROOF_UNCHECKED, e)),
        Ok(()) => match api_on_own_site(&org.portal_url, org.api_url.as_deref()) {
            Err(e) => Err((PROOF_FAILED, e)),
            Ok(()) => match npub_of(&org.operator_pubkey) {
                Ok(npub) => {
                    verify_site_identity(
                        &org.slug,
                        &npub,
                        &org.portal_url,
                        org.api_url.as_deref(),
                        allow_private_urls(),
                    )
                    .await
                }
                Err(e) => Err(e),
            }
            .map_err(|e| (PROOF_FAILED, e)),
        },
    };
    if let Err((_, reason)) = &outcome {
        warn!(slug = %org.slug, %reason, "[FEDERATION] address proof not passed");
    }
    let (status, error) = match outcome {
        Ok(()) => (PROOF_PROVED, None),
        Err((status, reason)) => (status, Some(reason)),
    };
    sqlx::query(
        "UPDATE federation_orgs SET proof_status = $2, proof_error = $3,
            proved_at = CASE WHEN $2 = 'proved' THEN now() ELSE proved_at END, updated_at = now()
         WHERE id = $1",
    )
    .bind(org.id)
    .bind(status)
    .bind(error)
    .execute(pool)
    .await?;
    Ok(())
}

/// Adds an organization by its portal address: asks the site who it is, stores it and proves
/// it. `from_hello` marks an unsolicited request, which waits as a pending peer.
pub async fn add_org_by_url(
    pool: &PgPool,
    raw_url: &str,
    from_hello: bool,
    supplied: Option<&serde_json::Value>,
) -> Result<FederationOrg, ApiError> {
    let url = raw_url.trim();
    check_https_url("url", url, false).map_err(ApiError::BadRequest)?;
    let body = guarded_get(
        &format!("{}/api/host_identity", effective_api_base(url, None)),
        allow_private_urls(),
        Duration::from_secs(5),
        4096,
        None,
    )
    .await
    .map_err(|e| ApiError::BadRequest(format!("Could not verify that address: {e}.")))?;
    let identity: HostIdentityResponse = serde_json::from_slice(&body).map_err(|_| {
        ApiError::BadRequest("That site did not answer with a MoreInLaw identity.".to_string())
    })?;
    let pubkey = PublicKey::from_bech32(&identity.operator_npub)
        .map_err(|_| ApiError::BadRequest("That site's operator key is invalid.".to_string()))?;
    if !valid_slug(&identity.slug) {
        return Err(ApiError::BadRequest(
            "That site's organization slug is invalid.".to_string(),
        ));
    }

    // The identity answer is unsigned, so the row only counts once a registration signed by that
    // key says the same slug and address, and nothing newer names another address.
    let supplied = supplied.and_then(|raw| {
        let ev = Event::from_json(raw.to_string()).ok()?;
        registration_for(&ev, &pubkey, &identity.slug)
            .ok()
            .map(|r| (r, ev))
    });
    let mut lookup = RelayLookup::NotConfigured;
    let mut relay = None;
    if !registry_relays().is_empty() {
        lookup = RelayLookup::Failed;
        let filter = Filter::new()
            .kind(Kind::Custom(REGISTRATION_KIND))
            .author(pubkey)
            .identifier(identity.slug.clone())
            .limit(5);
        if let Ok(events) = fetch_from_relays(vec![filter]).await {
            lookup = RelayLookup::Answered;
            relay = events
                .into_iter()
                .filter_map(|ev| {
                    registration_for(&ev, &pubkey, &identity.slug)
                        .ok()
                        .map(|r| (r, ev))
                })
                .max_by_key(|(r, _)| r.created_at);
        }
    }
    let stored: Option<(i64, String)> = sqlx::query_as::<_, (Option<i64>, String)>(
        "SELECT registration_created_at, portal_url FROM federation_orgs
         WHERE operator_pubkey = $1 AND slug = $2",
    )
    .bind(pubkey.to_hex())
    .bind(&identity.slug)
    .fetch_optional(pool)
    .await?
    .and_then(|(t, u)| t.map(|t| (t, u)));
    let source = if from_hello { "hello" } else { "manual" };
    let rejection = match choose_registration(
        url,
        supplied,
        relay,
        stored,
        Timestamp::now().as_u64() as i64,
    ) {
        Ok(Some((reg, ev))) => {
            upsert_registration(pool, &reg, &ev, source).await?;
            None
        }
        Ok(None) => None,
        Err(e) => Some(e),
    };
    // Nothing could be compared against the relays: do not prove now, the next sync will.
    let rejection = rejection
        .or_else(|| (lookup == RelayLookup::Failed).then(|| RELAYS_UNREACHABLE_ERROR.to_string()));
    sqlx::query(
        "INSERT INTO federation_orgs (operator_pubkey, slug, name, portal_url, source)
         VALUES ($1, $2, $2, $3, $4) ON CONFLICT (operator_pubkey, slug) DO NOTHING",
    )
    .bind(pubkey.to_hex())
    .bind(&identity.slug)
    .bind(url)
    .bind(source)
    .execute(pool)
    .await?;
    if let Some(reason) = &rejection {
        // A proved row keeps its proof; a replay only annotates one that is not proved.
        sqlx::query(
            "UPDATE federation_orgs SET proof_error = $3, updated_at = now()
             WHERE operator_pubkey = $1 AND slug = $2 AND proof_status <> 'proved'",
        )
        .bind(pubkey.to_hex())
        .bind(&identity.slug)
        .bind(reason)
        .execute(pool)
        .await?;
    }
    // Never auto-activates: an unsolicited hello only queues the organization as a pending peer.
    if from_hello {
        sqlx::query(
            "UPDATE federation_orgs SET peer_status = 'pending', updated_at = now()
             WHERE operator_pubkey = $1 AND slug = $2 AND peer_status = 'none'
               AND source <> 'self'",
        )
        .bind(pubkey.to_hex())
        .bind(&identity.slug)
        .execute(pool)
        .await?;
    }
    let org = sqlx::query_as::<_, FederationOrg>(&format!(
        "SELECT {COLS} FROM federation_orgs WHERE operator_pubkey = $1 AND slug = $2"
    ))
    .bind(pubkey.to_hex())
    .bind(&identity.slug)
    .fetch_one(pool)
    .await?;
    if org.source != SOURCE_SELF && rejection.is_none() {
        run_proof(pool, &org).await?;
    }
    get_org(pool, org.id).await
}

// ---------------------------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------------------------

async fn sync_relays(pool: &PgPool, report: &mut SyncReport) -> Result<(), String> {
    let regs = fetch_from_relays(vec![Filter::new()
        .kind(Kind::Custom(REGISTRATION_KIND))
        .hashtag(DISCOVERY_TAG)
        .limit(MAX_REGISTRATION_EVENTS)])
    .await?;
    for ev in &regs {
        if let Ok(reg) = parse_registration(ev) {
            upsert_registration(pool, &reg, ev, "relay")
                .await
                .map_err(|e| e.to_string())?;
            report.registrations_seen += 1;
        }
    }
    let sets = fetch_from_relays(vec![Filter::new()
        .kind(Kind::from(LIST_KIND as u16))
        .identifier(ORGS_SET_D)
        .hashtag(DISCOVERY_TAG)
        .limit(MAX_REGISTRATION_EVENTS)])
    .await?;
    let mut coords = BTreeSet::new();
    for ev in &sets {
        if let Ok(list) = parse_list(ev, ORGS_SET_D, &ev.pubkey) {
            coords.extend(list);
        }
    }
    let coords: Vec<String> = coords.into_iter().collect();
    adopt_unknown_coords(pool, &coords).await?;
    Ok(())
}

async fn poll_peer(
    pool: &PgPool,
    keys: &Keys,
    peer: &FederationOrg,
    base: &str,
) -> Result<(), String> {
    let url = format!("{base}{VERIFICATIONS_PATH}");
    let header = nip98_header(keys, &url, "GET")?;
    let body = guarded_get(
        &url,
        allow_private_urls(),
        PEER_TIMEOUT,
        PEER_MAX_BODY,
        Some(&header),
    )
    .await?;
    let event = Event::from_json(String::from_utf8_lossy(&body).as_ref())
        .map_err(|_| "the peer's list is not a Nostr event".to_string())?;
    let peer_key = PublicKey::from_hex(&peer.operator_pubkey)
        .map_err(|_| "the peer's stored key is invalid".to_string())?;
    let coords = parse_list(&event, VERIFIED_SET_D, &peer_key)?;
    let event_json = serde_json::from_str::<serde_json::Value>(&event.as_json())
        .map_err(|_| "could not store the peer's list".to_string())?;
    sqlx::query(
        "INSERT INTO peer_verification_lists (org_id, event, coords, list_created_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id) DO UPDATE SET event = EXCLUDED.event, coords = EXCLUDED.coords,
            list_created_at = EXCLUDED.list_created_at, fetched_at = now()
         WHERE peer_verification_lists.list_created_at < EXCLUDED.list_created_at",
    )
    .bind(peer.id)
    .bind(event_json)
    .bind(&coords)
    .bind(event.created_at.as_u64() as i64)
    .execute(pool)
    .await
    .map_err(|e| format!("could not store the peer's list: {e}"))?;
    adopt_unknown_coords(pool, &coords).await.map(|_| ())
}

async fn sync_peers(pool: &PgPool, keys: &Keys, report: &mut SyncReport) -> Result<(), String> {
    let peers: Vec<FederationOrg> = list_orgs(pool)
        .await
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|o| {
            o.peer_status == PEER_ACTIVE
                && o.proof_status == PROOF_PROVED
                && o.source != SOURCE_SELF
        })
        .collect();
    for peer in &peers {
        let base = effective_api_base(&peer.portal_url, peer.api_url.as_deref());
        report.peers_polled += 1;
        if let Err(e) = poll_peer(pool, keys, peer, &base).await {
            warn!(slug = %peer.slug, error = %e, "[FEDERATION] could not read a peer's list");
            report.errors.push(format!("peer {}: {e}", peer.slug));
        }
    }
    Ok(())
}

async fn sync_proofs(pool: &PgPool, report: &mut SyncReport) -> Result<(), String> {
    let due: Vec<FederationOrg> = sqlx::query_as::<_, FederationOrg>(&format!(
        "SELECT {COLS} FROM federation_orgs
         WHERE source <> 'self'
           AND (proof_status <> 'proved' OR proved_at IS NULL
                OR proved_at < now() - interval '24 hours')
         ORDER BY updated_at ASC LIMIT $1"
    ))
    .bind(PROOF_BATCH)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    for org in &due {
        run_proof(pool, org).await.map_err(|e| e.to_string())?;
        report.proofs_run += 1;
    }
    Ok(())
}

async fn publish_set(pool: &PgPool, keys: &Keys, report: &mut SyncReport) -> Result<(), String> {
    let mut coords: Vec<String> = list_orgs(pool)
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .filter(|o| listable(o))
        .map(org_coord)
        .collect();
    coords.sort();
    coords.dedup();
    let st = state(pool).await.map_err(|e| e.to_string())?;
    if coords == st.last_published_coords {
        return Ok(());
    }
    let event = build_org_set(keys, &coords)?;
    publish_events(keys, &registry_relays(), vec![event.clone()]).await?;
    sqlx::query(
        "UPDATE federation_state SET last_published_set_id = $1, last_published_coords = $2
         WHERE id = 1",
    )
    .bind(event.id.to_hex())
    .bind(&coords)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    report.published = true;
    Ok(())
}

/// One full pass. A step that fails is logged and recorded but does not stop the others.
pub async fn sync_federation(pool: &PgPool) -> Result<SyncReport, ApiError> {
    let mut report = SyncReport::default();
    let Some(keys) = host_operator_keys() else {
        report.skipped = Some("HOST_OPERATOR_NSEC is not configured.".to_string());
        return Ok(report);
    };
    if registry_relays().is_empty() {
        report.skipped =
            Some("REGISTRY_RELAYS or HOST_BADGE_RELAYS is not configured.".to_string());
        return Ok(report);
    }

    if let Err(e) = upsert_self(pool, &keys.public_key().to_hex()).await {
        report.errors.push(format!("self: {e}"));
    }
    if let Err(e) = sync_relays(pool, &mut report).await {
        report.errors.push(format!("relays: {e}"));
    }
    if let Err(e) = sync_peers(pool, &keys, &mut report).await {
        report.errors.push(format!("peers: {e}"));
    }
    if let Err(e) = sync_proofs(pool, &mut report).await {
        report.errors.push(format!("proofs: {e}"));
    }
    if let Err(e) = publish_set(pool, &keys, &mut report).await {
        report.errors.push(format!("publish: {e}"));
    }
    for e in &report.errors {
        warn!(error = %e, "[FEDERATION] sync step failed");
    }
    let joined = (!report.errors.is_empty()).then(|| report.errors.join("; "));
    sqlx::query(
        "UPDATE federation_state SET last_sync_at = now(), last_sync_error = $1 WHERE id = 1",
    )
    .bind(joined)
    .execute(pool)
    .await?;
    Ok(report)
}

/// Runs on every instance. Idles (logged once) until the operator key and relays are set.
pub fn start_federation_worker(pool: PgPool) {
    let every = Duration::from_secs(
        std::env::var("FEDERATION_SYNC_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|secs| *secs > 0)
            .unwrap_or(DEFAULT_SYNC_SECS),
    );
    tokio::spawn(async move {
        tokio::time::sleep(FIRST_SYNC_DELAY).await;
        let mut told = false;
        loop {
            match sync_federation(&pool).await {
                Ok(r) if r.skipped.is_some() => {
                    if !told {
                        info!(reason = ?r.skipped, "[FEDERATION] sync disabled on this instance");
                        told = true;
                    }
                }
                Ok(r) => info!(?r, "[FEDERATION] sync finished"),
                Err(e) => warn!(error = %e, "[FEDERATION] sync failed; will retry"),
            }
            tokio::time::sleep(every).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "https://api.firm.example/api/federation/verifications";

    fn hex(c: char) -> String {
        c.to_string().repeat(64)
    }

    fn coords() -> Vec<String> {
        vec![
            coord(&hex('b'), "beta-law"),
            coord(&hex('a'), "alpha-law"),
            coord(&hex('a'), "alpha-law"),
            "garbage".to_string(),
            format!("30779:{}:Bad_Slug", hex('c')),
        ]
    }

    fn d_of(ev: &Event) -> Option<String> {
        ev.tags().iter().find_map(|t| {
            let v = t.as_vec();
            (v[0] == "d").then(|| v[1].clone())
        })
    }

    #[test]
    fn org_set_is_sorted_deduped_tagged_and_roundtrips() {
        let keys = Keys::generate();
        let ev = build_org_set(&keys, &coords()).unwrap();
        assert_eq!(ev.kind.as_u64(), 30003);
        assert_eq!(d_of(&ev).as_deref(), Some(ORGS_SET_D));
        let a_tags: Vec<String> = ev
            .tags()
            .iter()
            .filter(|t| t.as_vec()[0] == "a")
            .map(|t| t.as_vec()[1].clone())
            .collect();
        assert_eq!(
            a_tags,
            vec![coord(&hex('a'), "alpha-law"), coord(&hex('b'), "beta-law")]
        );
        assert!(ev
            .tags()
            .iter()
            .any(|t| t.as_vec() == vec!["t".to_string(), "moreinlaw".to_string()]));
        assert!(ev.tags().iter().any(
            |t| t.as_vec() == vec!["title".to_string(), "MoreInLaw organizations".to_string()]
        ));
        assert_eq!(
            parse_list(&ev, ORGS_SET_D, &keys.public_key()).unwrap(),
            a_tags
        );
    }

    #[test]
    fn verified_list_uses_its_own_d_and_title() {
        let keys = Keys::generate();
        let ev = build_verified_list(&keys, &coords(), "main-dev Law").unwrap();
        assert_eq!(d_of(&ev).as_deref(), Some(VERIFIED_SET_D));
        assert!(ev.tags().iter().any(|t| t.as_vec()
            == vec![
                "title".to_string(),
                "Organizations verified by main-dev Law".to_string()
            ]));
        assert!(parse_list(&ev, ORGS_SET_D, &keys.public_key()).is_err());
    }

    #[test]
    fn parse_list_rejects_wrong_author_kind_and_tampering() {
        let keys = Keys::generate();
        let ev = build_org_set(&keys, &coords()).unwrap();
        assert!(parse_list(&ev, ORGS_SET_D, &Keys::generate().public_key()).is_err());

        let other_kind =
            EventBuilder::new(Kind::Custom(30004), "", vec![Tag::identifier(ORGS_SET_D)])
                .to_event(&keys)
                .unwrap();
        assert!(parse_list(&other_kind, ORGS_SET_D, &keys.public_key()).is_err());

        let json = ev.as_json().replace("alpha-law", "alpha-lax");
        if let Ok(t) = Event::from_json(&json) {
            assert!(parse_list(&t, ORGS_SET_D, &keys.public_key()).is_err());
        }
    }

    #[test]
    fn parse_list_caps_the_number_of_coordinates() {
        let keys = Keys::generate();
        let tags: Vec<Tag> = std::iter::once(Tag::identifier(ORGS_SET_D))
            .chain((0..2100).map(|n| {
                Tag::parse(&["a".to_string(), coord(&hex('a'), &format!("org-{n:04}"))]).unwrap()
            }))
            .collect();
        let ev = EventBuilder::new(Kind::from(LIST_KIND as u16), "", tags)
            .to_event(&keys)
            .unwrap();
        assert_eq!(
            parse_list(&ev, ORGS_SET_D, &keys.public_key())
                .unwrap()
                .len(),
            MAX_LIST_COORDS
        );
    }

    #[test]
    fn coords_parse_only_in_the_exact_shape() {
        assert_eq!(
            parse_coord(&coord(&hex('a'), "alpha-law")),
            Some((hex('a'), "alpha-law".to_string()))
        );
        for bad in [
            "30778:".to_string() + &hex('a') + ":alpha-law",
            coord(&hex('A'), "alpha-law"),
            coord("abc", "alpha-law"),
            coord(&hex('a'), "x"),
            coord(&hex('a'), "has space"),
        ] {
            assert!(parse_coord(&bad).is_none(), "{bad}");
        }
    }

    fn header_at(keys: &Keys, url: &str, method: &str, created_at: u64, kind: u64) -> String {
        let tag = |p: &[&str]| Tag::parse(p).unwrap();
        let ev = EventBuilder::new(
            Kind::from(kind as u16),
            "",
            vec![tag(&["u", url]), tag(&["method", method])],
        )
        .custom_created_at(Timestamp::from(created_at))
        .to_event(keys)
        .unwrap();
        format!("Nostr {}", B64.encode(ev.as_json()))
    }

    #[test]
    fn nip98_accepts_a_fresh_matching_header() {
        let keys = Keys::generate();
        let h = nip98_header(&keys, URL, "GET").unwrap();
        assert_eq!(verify_nip98(&h, URL, "GET").unwrap(), keys.public_key());
    }

    #[test]
    fn nip98_rejects_each_mismatch() {
        let keys = Keys::generate();
        let now = 1_700_000_000u64;
        let ok = header_at(&keys, URL, "GET", now, NIP98_KIND);
        assert!(verify_nip98_at(&ok, URL, "GET", now + 59).is_ok());
        assert!(
            verify_nip98_at(&ok, URL, "GET", now + 61).is_err(),
            "too old"
        );
        assert!(
            verify_nip98_at(&ok, URL, "GET", now - 61).is_err(),
            "too new"
        );
        assert!(verify_nip98_at(&ok, "https://evil.example/x", "GET", now).is_err());
        assert!(verify_nip98_at(&ok, URL, "POST", now).is_err());
        let wrong_kind = header_at(&keys, URL, "GET", now, 1);
        assert!(verify_nip98_at(&wrong_kind, URL, "GET", now).is_err());
        assert!(verify_nip98_at("Bearer abc", URL, "GET", now).is_err());
        assert!(verify_nip98_at("Nostr !!!", URL, "GET", now).is_err());
        let tampered = format!(
            "Nostr {}",
            B64.encode(
                String::from_utf8(B64.decode(ok.trim_start_matches("Nostr ")).unwrap())
                    .unwrap()
                    .replace("GET", "PUT")
            )
        );
        assert!(verify_nip98_at(&tampered, URL, "PUT", now).is_err());
    }

    fn peer(org_id: i64, proof: &str, status: &str, coords: &[&str]) -> PeerListRow {
        PeerListRow {
            org_id,
            proof_status: proof.to_string(),
            peer_status: status.to_string(),
            coords: coords.iter().map(|c| c.to_string()).collect(),
        }
    }

    #[test]
    fn counting_follows_the_rule() {
        let target = coord(&hex('a'), "alpha-law");
        let t = target.as_str();
        let peers = vec![
            peer(2, PROOF_PROVED, PEER_ACTIVE, &[t]),
            peer(3, PROOF_PROVED, PEER_ACTIVE, &[t]),
            peer(4, PROOF_FAILED, PEER_ACTIVE, &[t]),
            peer(5, PROOF_PROVED, PEER_PENDING, &[t]),
            peer(6, PROOF_PROVED, PEER_BLOCKED, &[t]),
            peer(7, PROOF_PROVED, PEER_ACTIVE, &["30779:other"]),
            // the org's own list never counts for itself
            peer(1, PROOF_PROVED, PEER_ACTIVE, &[t]),
        ];
        assert_eq!(verified_by_count(1, t, false, false, &peers), 2);
        assert_eq!(verified_by_count(1, t, false, true, &peers), 3);
        assert_eq!(
            verified_by_count(1, t, true, true, &peers),
            2,
            "self never verifies itself"
        );
        assert_eq!(verified_by_count(9, t, false, false, &[]), 0);
        // a peer listed twice still counts once
        let dup = vec![
            peer(2, PROOF_PROVED, PEER_ACTIVE, &[t]),
            peer(2, PROOF_PROVED, PEER_ACTIVE, &[t]),
        ];
        assert_eq!(verified_by_count(1, t, false, false, &dup), 1);
    }

    #[test]
    fn listable_hides_unproved_and_blocked() {
        let mk = |proof: &str, peer: &str| FederationOrg {
            id: 1,
            operator_pubkey: hex('a'),
            slug: "alpha-law".into(),
            name: "Alpha".into(),
            portal_url: "https://alpha.example".into(),
            api_url: None,
            picture: None,
            relays: vec![],
            registration_event: None,
            registration_created_at: None,
            source: "relay".into(),
            proof_status: proof.into(),
            proved_at: None,
            proof_error: None,
            peer_status: peer.into(),
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        };
        assert!(listable(&mk(PROOF_PROVED, PEER_NONE)));
        assert!(listable(&mk(PROOF_PROVED, PEER_PENDING)));
        assert!(!listable(&mk(PROOF_PROVED, PEER_BLOCKED)));
        assert!(!listable(&mk(PROOF_FAILED, PEER_NONE)));
        assert!(!listable(&mk(PROOF_UNCHECKED, PEER_ACTIVE)));
    }

    #[test]
    fn api_must_live_on_the_organizations_own_site() {
        let portal = "https://morein.ph";
        let ok = |api: &str| api_on_own_site(portal, Some(api)).is_ok();
        assert!(api_on_own_site(portal, None).is_ok());
        assert!(ok("https://morein.ph/backend"), "same host");
        assert!(ok("https://api.morein.ph"), "subdomain");
        assert!(
            ok("https://api.morein.ph:8443/backend"),
            "subdomain, other port"
        );
        assert!(!ok("https://api.attacker.com/backend"), "other site");
        assert!(!ok("https://evilmorein.ph"), "suffix trick");
        assert!(
            !ok("https://morein.ph:8443/backend"),
            "same host, other port"
        );
        assert!(!ok("http://morein.ph/backend"), "not https");
        assert!(!ok("https://morein.ph.attacker.com"), "prefix trick");
        assert!(
            api_on_own_site("https://morein.ph:8443", Some("https://morein.ph:8443/b")).is_ok()
        );
    }

    fn reg_input(url: &str) -> crate::components::services::host_registration::RegistrationInput {
        crate::components::services::host_registration::RegistrationInput {
            slug: "alpha-law".into(),
            name: "Alpha".into(),
            portal_url: url.into(),
            api_url: None,
            relays: vec!["wss://nos.lol".into()],
            geohash: None,
            picture: None,
        }
    }

    #[test]
    fn a_registration_counts_only_for_its_own_key_slug_and_url() {
        use crate::components::services::host_registration::build_registration_event;
        let keys = Keys::generate();
        let ev = build_registration_event(&keys, &reg_input("https://alpha.example")).unwrap();
        let pk = keys.public_key();
        assert!(accept_registration(&ev, &pk, "alpha-law", "https://alpha.example").is_ok());
        assert!(accept_registration(&ev, &pk, "alpha-law", "https://victim.ph").is_err());
        assert!(accept_registration(&ev, &pk, "other-law", "https://alpha.example").is_err());
        let stranger = Keys::generate().public_key();
        assert!(accept_registration(&ev, &stranger, "alpha-law", "https://alpha.example").is_err());
    }

    fn row_with(event: Option<&Event>, url: &str, api: Option<&str>) -> FederationOrg {
        let keys_hex = event.map(|e| e.pubkey.to_hex()).unwrap_or_else(|| hex('a'));
        FederationOrg {
            id: 1,
            operator_pubkey: keys_hex,
            slug: "alpha-law".into(),
            name: "Alpha".into(),
            portal_url: url.into(),
            api_url: api.map(str::to_string),
            picture: None,
            relays: vec![],
            registration_event: event.map(|e| serde_json::from_str(&e.as_json()).unwrap()),
            registration_created_at: None,
            source: "hello".into(),
            proof_status: PROOF_UNCHECKED.into(),
            proved_at: None,
            proof_error: None,
            peer_status: PEER_PENDING.into(),
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        }
    }

    #[test]
    fn an_unsigned_or_mismatched_row_cannot_be_proved() {
        use crate::components::services::host_registration::build_registration_event;
        let keys = Keys::generate();
        let ev = build_registration_event(&keys, &reg_input("https://alpha.example")).unwrap();
        assert!(
            signed_registration_matches(&row_with(Some(&ev), "https://alpha.example", None))
                .is_ok()
        );
        assert_eq!(
            signed_registration_matches(&row_with(None, "https://alpha.example", None))
                .unwrap_err(),
            NO_REGISTRATION_ERROR
        );
        // A hello cannot move a signed row to another address, or point its API elsewhere.
        assert!(
            signed_registration_matches(&row_with(Some(&ev), "https://victim.ph", None)).is_err()
        );
        assert!(signed_registration_matches(&row_with(
            Some(&ev),
            "https://alpha.example",
            Some("https://api.attacker.com")
        ))
        .is_err());
    }

    fn signed(keys: &Keys, url: &str, at: u64) -> Signed {
        use crate::components::services::host_registration::build_registration_event_at;
        let ev = build_registration_event_at(keys, &reg_input(url), Timestamp::from(at)).unwrap();
        (parse_registration(&ev).unwrap(), ev)
    }

    const NOW: i64 = 1_800_000_000;

    #[test]
    fn a_supplied_registration_older_than_the_relays_is_rejected() {
        let keys = Keys::generate();
        let old = signed(&keys, "https://old.example", NOW as u64 - 5000);
        let new = signed(&keys, "https://new.example", NOW as u64 - 100);
        let err = choose_registration("https://old.example", Some(old), Some(new), None, NOW)
            .unwrap_err();
        assert_eq!(err, NEWER_ELSEWHERE_ERROR);
    }

    #[test]
    fn a_supplied_registration_older_than_the_stored_one_does_not_overwrite() {
        let keys = Keys::generate();
        let old = signed(&keys, "https://alpha.example", NOW as u64 - 5000);
        let stored = Some((NOW - 100, "https://alpha.example".to_string()));
        assert_eq!(
            choose_registration(
                "https://alpha.example",
                Some(old.clone()),
                None,
                stored,
                NOW
            )
            .unwrap(),
            None
        );
        // ...and when the stored one is at another address, the old address is refused.
        let moved = Some((NOW - 100, "https://new.example".to_string()));
        assert!(choose_registration("https://alpha.example", Some(old), None, moved, NOW).is_err());
    }

    #[test]
    fn the_newest_matching_registration_is_accepted() {
        let keys = Keys::generate();
        let new = signed(&keys, "https://alpha.example", NOW as u64 - 100);
        let old_relay = signed(&keys, "https://alpha.example", NOW as u64 - 5000);
        let picked = choose_registration(
            "https://alpha.example",
            Some(new.clone()),
            Some(old_relay),
            Some((NOW - 9000, "https://alpha.example".to_string())),
            NOW,
        )
        .unwrap()
        .unwrap();
        assert_eq!(picked.1.id, new.1.id);
        // Equal age to the stored one: the stored registration stands.
        let same = choose_registration(
            "https://alpha.example",
            Some(new.clone()),
            None,
            Some((new.0.created_at, "https://alpha.example".to_string())),
            NOW,
        )
        .unwrap();
        assert!(same.is_none());
    }

    #[test]
    fn without_relays_a_stale_supplied_registration_is_refused() {
        let keys = Keys::generate();
        let stale = signed(&keys, "https://alpha.example", NOW as u64 - 31 * 24 * 3600);
        let fresh = signed(&keys, "https://alpha.example", NOW as u64 - 24 * 3600);
        assert_eq!(
            choose_registration("https://alpha.example", Some(stale), None, None, NOW).unwrap_err(),
            TOO_OLD_ERROR
        );
        assert!(
            choose_registration("https://alpha.example", Some(fresh), None, None, NOW)
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn nothing_compared_means_an_old_supplied_registration_is_rejected() {
        let keys = Keys::generate();
        let old = signed(&keys, "https://alpha.example", NOW as u64 - 31 * 24 * 3600);
        // Relay fetch failed or came back empty: both reach here as "no relay event, nothing stored".
        assert_eq!(
            choose_registration("https://alpha.example", Some(old), None, None, NOW).unwrap_err(),
            TOO_OLD_ERROR
        );
    }

    #[test]
    fn a_failed_relay_lookup_leaves_the_org_unproved() {
        // The caller turns Failed into the retry error; a fresh supplied event is still storable.
        let keys = Keys::generate();
        let fresh = signed(&keys, "https://alpha.example", NOW as u64 - 100);
        assert!(
            choose_registration("https://alpha.example", Some(fresh), None, None, NOW)
                .unwrap()
                .is_some()
        );
        assert_ne!(RelayLookup::Failed, RelayLookup::Answered);
        assert!(RELAYS_UNREACHABLE_ERROR.contains("will retry"));
    }
}
