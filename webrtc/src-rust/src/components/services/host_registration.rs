//! How an organization applies to be listed in MoreInLaw: the kind-30779 registration a Host
//! signs with its own operator key, and the checks the maintainer instance runs on one it reads
//! back from a relay. A registration that fails a check is dropped, so a Host that sees "my
//! organization never shows up" should look here first: a bad slug, a URL with a path or a
//! trailing slash, a relay that is not `wss://`, or an event whose signature does not verify.
//!
//! This runs when a Host presses "republish" on its own instance (build) and when the maintainer
//! instance ingests registrations from relays (parse). The rules mirror the CHECK constraints on
//! `host_organizations` (migration 109) so a value that passes here can never be refused by the
//! database halfway through an ingest.
//!
//! Kind 30779 is proprietary and addressable, like the 30777 badge and the maintainer-signed
//! 30778 directory entry it leads to. It is signed by the Host, never by the maintainer: it is a
//! claim, and only approval (which publishes the 30778) makes it a vouched-for listing.

use ::url::Url;
use nostr_sdk::prelude::*;

use super::nostr_keys::host_operator_keys;
use super::nostr_org_directory::publish_events;
use crate::components::errors::ApiError;

pub const REGISTRATION_KIND: u16 = 30779;
pub const SCHEMA_VERSION: &str = "1";
/// Hashtag every registration and org set carries so relays can be queried for MoreInLaw only.
pub const DISCOVERY_TAG: &str = "moreinlaw";

const MAX_NAME_CHARS: usize = 120;
const MAX_RELAYS: usize = 10;
const MAX_URL_CHARS: usize = 200;
const GEOHASH_ALPHABET: &str = "0123456789bcdefghjkmnpqrstuvwxyz";

/// What a Host says about itself, before it is signed.
#[derive(Debug, Clone, PartialEq)]
pub struct RegistrationInput {
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: Option<String>,
    pub relays: Vec<String>,
    pub geohash: Option<String>,
    /// Logo URL; when unset the builder points at this Host's Branding logo endpoint.
    pub picture: Option<String>,
}

/// A registration that passed every check, with the facts the signature proves.
#[derive(Debug, Clone, PartialEq)]
pub struct HostRegistration {
    pub slug: String,
    pub name: String,
    pub portal_url: String,
    pub api_url: Option<String>,
    pub operator_npub: String,
    pub relays: Vec<String>,
    pub geohash: Option<String>,
    pub picture: Option<String>,
    pub event_id: String,
    pub created_at: i64,
}

pub(crate) fn valid_slug(slug: &str) -> bool {
    (2..=63).contains(&slug.len())
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// The one spelling of a URL we accept: lowercase origin, default port dropped, no trailing
/// slash. The phone app compares the portal origin byte for byte against the `server` tag it
/// signs into a login, so a second spelling of the same site would break sign-in.
pub(crate) fn check_https_url(label: &str, raw: &str, allow_path: bool) -> Result<(), String> {
    if raw.is_empty() || raw.chars().count() > MAX_URL_CHARS {
        return Err(format!("{label} must be 1 to {MAX_URL_CHARS} characters"));
    }
    let url = Url::parse(raw).map_err(|_| format!("{label} is not a valid URL"))?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err(format!("{label} must be an https:// address"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(format!("{label} must not contain a username or password"));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(format!("{label} must not contain a query or fragment"));
    }
    if !allow_path && url.path() != "/" {
        return Err(format!(
            "{label} must be the site address only, with no path"
        ));
    }
    if raw.ends_with('/') {
        return Err(format!("{label} must not end with a slash"));
    }
    let origin = url.origin().ascii_serialization();
    let canonical = if url.path() == "/" {
        origin
    } else {
        format!("{origin}{}", url.path())
    };
    if canonical != raw {
        return Err(format!("{label} must be written as {canonical}"));
    }
    Ok(())
}

fn check_relay(raw: &str) -> Result<(), String> {
    let url = Url::parse(raw).map_err(|_| format!("relay {raw:?} is not a valid URL"))?;
    let bad = url.scheme() != "wss"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || raw.chars().count() > MAX_URL_CHARS;
    if bad {
        return Err(format!("relay {raw:?} must be a wss:// address"));
    }
    Ok(())
}

pub fn validate_input(input: &RegistrationInput) -> Result<(), String> {
    if !valid_slug(&input.slug) {
        return Err("slug must be 2 to 63 characters of a-z, 0-9 and '-'".to_string());
    }
    let name_len = input.name.chars().count();
    if input.name.trim().is_empty()
        || name_len > MAX_NAME_CHARS
        || input.name.chars().any(char::is_control)
    {
        return Err(format!("name must be 1 to {MAX_NAME_CHARS} characters"));
    }
    check_https_url("url", &input.portal_url, false)?;
    if let Some(api) = &input.api_url {
        check_https_url("api", api, true)?;
    }
    if input.relays.is_empty() || input.relays.len() > MAX_RELAYS {
        return Err(format!("list 1 to {MAX_RELAYS} relays"));
    }
    for relay in &input.relays {
        check_relay(relay)?;
    }
    if let Some(p) = &input.picture {
        check_https_url("picture", p, true)?;
    }
    if let Some(g) = &input.geohash {
        let ok = (1..=12).contains(&g.len()) && g.chars().all(|c| GEOHASH_ALPHABET.contains(c));
        if !ok {
            return Err("geohash must be 1 to 12 characters of the geohash alphabet".to_string());
        }
    }
    Ok(())
}

pub fn build_registration_event(keys: &Keys, input: &RegistrationInput) -> Result<Event, String> {
    build_registration_event_at(keys, input, Timestamp::now())
}

/// Same as `build_registration_event` with an explicit time. Ingest keeps the newest event per
/// Host, so tests need to sign an older and a newer one.
pub fn build_registration_event_at(
    keys: &Keys,
    input: &RegistrationInput,
    created_at: Timestamp,
) -> Result<Event, String> {
    validate_input(input)?;
    let tag = |parts: &[&str]| Tag::parse(parts).map_err(|e| format!("could not build tag: {e}"));

    let mut tags = vec![
        Tag::identifier(input.slug.clone()),
        tag(&["name", &input.name])?,
        tag(&["url", &input.portal_url])?,
    ];
    if let Some(api) = &input.api_url {
        tags.push(tag(&["api", api])?);
    }
    if let Some(g) = &input.geohash {
        tags.push(tag(&["g", g])?);
    }
    let picture = match &input.picture {
        Some(p) => p.clone(),
        None => format!(
            "{}/api/host_branding/logo",
            effective_api_base(&input.portal_url, input.api_url.as_deref())
        ),
    };
    tags.push(tag(&["picture", &picture])?);
    for relay in &input.relays {
        tags.push(tag(&["relay", relay])?);
    }
    tags.push(tag(&["t", DISCOVERY_TAG])?);
    tags.push(tag(&["v", SCHEMA_VERSION])?);

    EventBuilder::new(Kind::Custom(REGISTRATION_KIND), "{}", tags)
        .custom_created_at(created_at)
        .to_event(keys)
        .map_err(|e| format!("could not sign the registration: {e}"))
}

fn set_once(slot: &mut Option<String>, key: &str, value: String) -> Result<(), String> {
    if slot.is_some() {
        return Err(format!("registration repeats the '{key}' tag"));
    }
    *slot = Some(value);
    Ok(())
}

/// Checks a kind-30779 event from a relay. Anything that is not exactly what
/// `build_registration_event` makes is refused, because the signature only proves who sent it,
/// not that what they claim is safe to list.
pub fn parse_registration(event: &Event) -> Result<HostRegistration, String> {
    if event.kind != Kind::Custom(REGISTRATION_KIND) {
        return Err("not a registration event".to_string());
    }
    event
        .verify()
        .map_err(|_| "the registration's signature does not verify".to_string())?;

    let (mut slug, mut name, mut url, mut api, mut geohash, mut version, mut picture) =
        (None, None, None, None, None, None, None);
    let mut relays = Vec::new();
    for tag in event.tags() {
        let parts = tag.as_vec();
        let (Some(key), Some(value)) = (parts.first(), parts.get(1)) else {
            continue;
        };
        let value = value.clone();
        match key.as_str() {
            "d" => set_once(&mut slug, "d", value)?,
            "name" => set_once(&mut name, "name", value)?,
            "url" => set_once(&mut url, "url", value)?,
            "api" => set_once(&mut api, "api", value)?,
            "g" => set_once(&mut geohash, "g", value)?,
            "picture" => set_once(&mut picture, "picture", value)?,
            "v" => set_once(&mut version, "v", value)?,
            "relay" => relays.push(value),
            _ => {}
        }
    }

    if version.as_deref() != Some(SCHEMA_VERSION) {
        return Err("registration has a missing or unsupported version".to_string());
    }
    let input = RegistrationInput {
        slug: slug.ok_or("registration has no 'd' tag")?,
        name: name.ok_or("registration has no 'name' tag")?,
        portal_url: url.ok_or("registration has no 'url' tag")?,
        api_url: api,
        relays,
        geohash,
        picture,
    };
    validate_input(&input)?;

    Ok(HostRegistration {
        slug: input.slug,
        name: input.name,
        portal_url: input.portal_url,
        api_url: input.api_url,
        operator_npub: event
            .pubkey
            .to_bech32()
            .map_err(|e| format!("could not encode the operator key: {e}"))?,
        relays: input.relays,
        geohash: input.geohash,
        picture: input.picture,
        event_id: event.id.to_hex(),
        created_at: event.created_at.as_u64() as i64,
    })
}

/// Signs this Host's registration with its operator key and publishes it to its badge relays.
/// Returns the event so the maintainer instance can also list itself without a relay round trip.
pub async fn publish_host_registration() -> Result<Event, ApiError> {
    let keys = host_operator_keys().ok_or_else(|| {
        ApiError::Internal(
            "Host operator key is not configured (HOST_OPERATOR_NSEC unset or invalid)."
                .to_string(),
        )
    })?;
    let input = input_from_lookup(|k| std::env::var(k).ok())
        .map_err(|e| ApiError::Internal(format!("Host registration is not configured: {e}.")))?;
    let event = build_registration_event(&keys, &input).map_err(ApiError::Internal)?;
    publish_events(&keys, &input.relays, vec![event.clone()])
        .await
        .map_err(ApiError::Internal)?;
    Ok(event)
}

/// Reads the registration a Host's own environment describes (`HOST_ORG_SLUG`, `HOST_ORG_NAME`,
/// `HOST_ORG_URL`, `HOST_API_URL`, `HOST_BADGE_RELAYS`, `HOST_ORG_GEOHASH`, `HOST_ORG_PICTURE`).
pub fn input_from_lookup<F>(get: F) -> Result<RegistrationInput, String>
where
    F: Fn(&str) -> Option<String>,
{
    let optional = |key: &str| {
        get(key)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let required = |key: &str| optional(key).ok_or_else(|| format!("{key} is not set"));

    let input = RegistrationInput {
        slug: required("HOST_ORG_SLUG")?,
        name: required("HOST_ORG_NAME")?,
        portal_url: required("HOST_ORG_URL")?,
        api_url: optional("HOST_API_URL"),
        relays: required("HOST_BADGE_RELAYS")?
            .split(',')
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
            .collect(),
        geohash: optional("HOST_ORG_GEOHASH"),
        picture: optional("HOST_ORG_PICTURE"),
    };
    validate_input(&input)?;
    Ok(input)
}

/// Where a client reaches this organization's API: the explicit `api` value, or the portal with
/// `/backend` (how the shipped Caddy config routes the backend).
pub fn effective_api_base(portal_url: &str, api_url: Option<&str>) -> String {
    match api_url {
        Some(api) => api.to_string(),
        None => format!("{portal_url}/backend"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> RegistrationInput {
        RegistrationInput {
            slug: "main-org".into(),
            name: "main-org".into(),
            portal_url: "https://main-org.example".into(),
            api_url: None,
            relays: vec!["wss://relay.damus.io".into(), "wss://nos.lol".into()],
            geohash: Some("wdw4f".into()),
            picture: None,
        }
    }

    fn built(keys: &Keys, i: &RegistrationInput) -> Event {
        build_registration_event(keys, i).expect("valid input builds")
    }

    #[test]
    fn registration_roundtrip_builds_and_parses() {
        let keys = Keys::generate();
        let mut i = input();
        i.api_url = Some("https://main-org.example/backend".into());
        let reg = parse_registration(&built(&keys, &i)).unwrap();
        assert_eq!(reg.slug, i.slug);
        assert_eq!(reg.name, i.name);
        assert_eq!(reg.portal_url, i.portal_url);
        assert_eq!(reg.api_url, i.api_url);
        assert_eq!(reg.relays, i.relays);
        assert_eq!(reg.geohash, i.geohash);
        assert_eq!(reg.operator_npub, keys.public_key().to_bech32().unwrap());
    }

    #[test]
    fn picture_defaults_to_branding_logo_and_roundtrips() {
        let keys = Keys::generate();
        let reg = parse_registration(&built(&keys, &input())).unwrap();
        assert_eq!(
            reg.picture.as_deref(),
            Some("https://main-org.example/backend/api/host_branding/logo")
        );
        let mut i = input();
        i.picture = Some("https://cdn.example/logo.png".into());
        let reg = parse_registration(&built(&keys, &i)).unwrap();
        assert_eq!(reg.picture, i.picture);
    }

    #[test]
    fn picture_must_be_https_and_is_validated_on_parse() {
        let mut i = input();
        i.picture = Some("http://cdn.example/logo.png".into());
        assert!(validate_input(&i).is_err());
        let keys = Keys::generate();
        let ev = EventBuilder::new(
            Kind::Custom(REGISTRATION_KIND),
            "{}",
            vec![
                Tag::identifier("main-org"),
                Tag::parse(&["name", "main-org"]).unwrap(),
                Tag::parse(&["url", "https://main-org.example"]).unwrap(),
                Tag::parse(&["picture", "javascript:alert(1)"]).unwrap(),
                Tag::parse(&["relay", "wss://nos.lol"]).unwrap(),
                Tag::parse(&["v", "1"]).unwrap(),
            ],
        )
        .to_event(&keys)
        .unwrap();
        assert!(parse_registration(&ev).is_err());
    }

    #[test]
    fn built_registration_carries_the_discovery_tag() {
        let ev = built(&Keys::generate(), &input());
        let has_t = ev.tags().iter().any(|t| {
            let v = t.as_vec();
            v.first().map(String::as_str) == Some("t")
                && v.get(1).map(String::as_str) == Some("moreinlaw")
        });
        assert!(has_t);
    }

    #[test]
    fn registration_without_optional_fields_roundtrips() {
        let keys = Keys::generate();
        let mut i = input();
        i.geohash = None;
        let reg = parse_registration(&built(&keys, &i)).unwrap();
        assert_eq!(reg.api_url, None);
        assert_eq!(reg.geohash, None);
    }

    #[test]
    fn registration_rejects_wrong_kind() {
        let keys = Keys::generate();
        let ev = EventBuilder::new(Kind::Custom(30778), "{}", vec![Tag::identifier("x-org")])
            .to_event(&keys)
            .unwrap();
        assert!(parse_registration(&ev).is_err());
    }

    #[test]
    fn registration_rejects_bad_slug() {
        for bad in [
            "A-org",
            "a",
            "has_underscore",
            "has space",
            &"a".repeat(64),
            "",
        ] {
            let mut i = input();
            i.slug = bad.into();
            assert!(
                validate_input(&i).is_err(),
                "slug {bad:?} should be rejected"
            );
        }
        for good in ["ab", "main-org", "a1-b2", &"a".repeat(63)] {
            let mut i = input();
            i.slug = good.into();
            assert!(validate_input(&i).is_ok(), "slug {good:?} should pass");
        }
    }

    #[test]
    fn registration_rejects_empty_or_long_name() {
        let mut i = input();
        i.name = "  ".into();
        assert!(validate_input(&i).is_err());
        i.name = "x".repeat(121);
        assert!(validate_input(&i).is_err());
        i.name = "x".repeat(120);
        assert!(validate_input(&i).is_ok());
    }

    #[test]
    fn registration_rejects_http_url() {
        let mut i = input();
        i.portal_url = "http://main-org.example".into();
        assert!(validate_input(&i).is_err());
    }

    #[test]
    fn registration_rejects_url_with_path_slash_query_or_credentials() {
        for bad in [
            "https://main-org.example/",
            "https://main-org.example/app",
            "https://main-org.example?x=1",
            "https://main-org.example#frag",
            "https://user:pw@main-org.example",
            "https://main-org.miphilippines.net",
            "https://main-org.example:443",
            "main-org.example",
            "",
        ] {
            let mut i = input();
            i.portal_url = bad.into();
            assert!(
                validate_input(&i).is_err(),
                "portal {bad:?} should be rejected"
            );
        }
    }

    #[test]
    fn registration_accepts_url_with_explicit_port() {
        let mut i = input();
        i.portal_url = "https://morein.example:8443".into();
        assert!(validate_input(&i).is_ok());
    }

    #[test]
    fn api_url_accepts_a_path_but_not_a_trailing_slash() {
        let mut i = input();
        i.api_url = Some("https://morein.ph/backend".into());
        assert!(validate_input(&i).is_ok());
        i.api_url = Some("https://morein.ph".into());
        assert!(validate_input(&i).is_ok());
        for bad in [
            "https://morein.ph/backend/",
            "https://morein.ph/",
            "http://morein.ph/backend",
            "https://morein.ph/backend?x=1",
            "https://u:p@morein.ph/backend",
        ] {
            i.api_url = Some(bad.into());
            assert!(
                validate_input(&i).is_err(),
                "api {bad:?} should be rejected"
            );
        }
    }

    #[test]
    fn registration_rejects_no_relays_too_many_or_insecure_relays() {
        let mut i = input();
        i.relays = vec![];
        assert!(validate_input(&i).is_err());
        i.relays = (0..11).map(|n| format!("wss://r{n}.example")).collect();
        assert!(validate_input(&i).is_err());
        i.relays = (0..10).map(|n| format!("wss://r{n}.example")).collect();
        assert!(validate_input(&i).is_ok());
        i.relays = vec!["ws://relay.example".into()];
        assert!(validate_input(&i).is_err());
        i.relays = vec!["https://relay.example".into()];
        assert!(validate_input(&i).is_err());
    }

    #[test]
    fn registration_rejects_bad_geohash() {
        for bad in ["WDW4F", "wdwa4", "", &"w".repeat(13), "wdw 4"] {
            let mut i = input();
            i.geohash = Some(bad.into());
            assert!(
                validate_input(&i).is_err(),
                "geohash {bad:?} should be rejected"
            );
        }
        let mut i = input();
        i.geohash = Some("wdw4f8k2m9pq".into());
        assert!(validate_input(&i).is_ok());
    }

    #[test]
    fn registration_rejects_tampered_event() {
        let keys = Keys::generate();
        let json = built(&keys, &input()).as_json();
        let tampered = json.replace("main-org", "Evil Law Firm");
        assert_ne!(json, tampered);
        // A tampered event may be refused when decoded or by parse_registration; either is a rejection.
        if let Ok(ev) = Event::from_json(&tampered) {
            assert!(parse_registration(&ev).is_err());
        }
    }

    #[test]
    fn registration_rejects_missing_or_unknown_version() {
        let keys = Keys::generate();
        let tags = |v: Option<&str>| {
            let mut t = vec![
                Tag::identifier("main-org"),
                Tag::parse(&["name", "main-org"]).unwrap(),
                Tag::parse(&["url", "https://main-org.example"]).unwrap(),
                Tag::parse(&["relay", "wss://nos.lol"]).unwrap(),
            ];
            if let Some(v) = v {
                t.push(Tag::parse(&["v", v]).unwrap());
            }
            t
        };
        for v in [None, Some("2")] {
            let ev = EventBuilder::new(Kind::Custom(REGISTRATION_KIND), "{}", tags(v))
                .to_event(&keys)
                .unwrap();
            assert!(
                parse_registration(&ev).is_err(),
                "version {v:?} should be rejected"
            );
        }
        let ok = EventBuilder::new(Kind::Custom(REGISTRATION_KIND), "{}", tags(Some("1")))
            .to_event(&keys)
            .unwrap();
        assert!(parse_registration(&ok).is_ok());
    }

    #[test]
    fn registration_rejects_duplicate_identity_tags() {
        let keys = Keys::generate();
        let ev = EventBuilder::new(
            Kind::Custom(REGISTRATION_KIND),
            "{}",
            vec![
                Tag::identifier("main-org"),
                Tag::identifier("other-org"),
                Tag::parse(&["name", "main-org"]).unwrap(),
                Tag::parse(&["url", "https://main-org.example"]).unwrap(),
                Tag::parse(&["relay", "wss://nos.lol"]).unwrap(),
                Tag::parse(&["v", "1"]).unwrap(),
            ],
        )
        .to_event(&keys)
        .unwrap();
        assert!(parse_registration(&ev).is_err());
    }

    #[test]
    fn effective_api_base_defaults_to_portal_backend() {
        assert_eq!(
            effective_api_base("https://morein.ph", None),
            "https://morein.ph/backend"
        );
        assert_eq!(
            effective_api_base("https://morein.ph", Some("https://api.morein.ph")),
            "https://api.morein.ph"
        );
    }

    #[test]
    fn input_from_lookup_reads_the_host_environment() {
        let env = |k: &str| match k {
            "HOST_ORG_SLUG" => Some("main-org".to_string()),
            "HOST_ORG_NAME" => Some("main-org".to_string()),
            "HOST_ORG_URL" => Some("https://main-org.example".to_string()),
            "HOST_BADGE_RELAYS" => Some(" wss://relay.damus.io , wss://nos.lol ,".to_string()),
            "HOST_ORG_GEOHASH" => Some("wdw4f".to_string()),
            _ => None,
        };
        let got = input_from_lookup(env).unwrap();
        assert_eq!(got, input());
    }

    #[test]
    fn input_from_lookup_names_the_missing_variable() {
        let env = |k: &str| match k {
            "HOST_ORG_SLUG" => Some("main-org".to_string()),
            _ => None,
        };
        let err = input_from_lookup(env).unwrap_err();
        assert!(err.contains("HOST_ORG_NAME"), "got: {err}");
    }

    #[test]
    fn input_from_lookup_treats_blank_optionals_as_unset() {
        let env = |k: &str| match k {
            "HOST_ORG_SLUG" => Some("main-org".to_string()),
            "HOST_ORG_NAME" => Some("main-org".to_string()),
            "HOST_ORG_URL" => Some("https://main-org.example".to_string()),
            "HOST_BADGE_RELAYS" => Some("wss://nos.lol".to_string()),
            "HOST_API_URL" => Some("   ".to_string()),
            "HOST_ORG_GEOHASH" => Some("".to_string()),
            _ => None,
        };
        let got = input_from_lookup(env).unwrap();
        assert_eq!(got.api_url, None);
        assert_eq!(got.geohash, None);
    }
}
