// Curated allowlist of Lightning wallet providers with a confirmed public pay/zap
// page for a lud16 address {user}@{domain}. Each provider has its own path shape
// under its own domain — NOT a shared `https://{domain}/{user}` convention (e.g.
// Alby nests it under `/p/`, Strike doesn't). `path_template` holds that shape with
// a literal "{user}" placeholder. Not every provider has a page at all (Wallet of
// Satoshi and most self-hosted LNURL servers don't) — unlisted domains simply get no
// external-zap option in the UI.
struct ZapProvider {
    domain: &'static str,
    display_name: &'static str,
    path_template: &'static str,
}

const ZAP_PROVIDERS: &[ZapProvider] = &[
    ZapProvider {
        domain: "getalby.com",
        display_name: "Alby",
        path_template: "/p/{user}",
    },
    ZapProvider {
        domain: "strike.me",
        display_name: "Strike",
        path_template: "/{user}",
    },
];

/// Given a raw `lightning_contact` value (which may be a lud16 address, a bech32
/// LNURL, or a raw URL), returns `(provider_display_name, page_url)` if it's a lud16
/// address whose domain is in the allowlist above.
pub fn external_zap_url(lud16: &str) -> Option<(String, String)> {
    let (user, domain) = lud16.trim().split_once('@')?;
    if user.is_empty() || domain.is_empty() {
        return None;
    }
    let provider = ZAP_PROVIDERS
        .iter()
        .find(|p| p.domain.eq_ignore_ascii_case(domain))?;
    let path = provider.path_template.replace("{user}", user);
    Some((
        provider.display_name.to_string(),
        format!("https://{domain}{path}"),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_known_provider() {
        assert_eq!(
            external_zap_url("name@getalby.com"),
            Some(("Alby".to_string(), "https://getalby.com/p/name".to_string()))
        );
        assert_eq!(
            external_zap_url("name@strike.me"),
            Some(("Strike".to_string(), "https://strike.me/name".to_string()))
        );
    }

    #[test]
    fn is_case_insensitive_on_domain() {
        assert_eq!(
            external_zap_url("name@GetAlby.com"),
            Some(("Alby".to_string(), "https://GetAlby.com/p/name".to_string()))
        );
    }

    #[test]
    fn rejects_unlisted_domain() {
        assert_eq!(external_zap_url("name@walletofsatoshi.com"), None);
    }

    #[test]
    fn rejects_non_lud16_values() {
        assert_eq!(external_zap_url("lnurl1dp68gurn8ghj7"), None);
        assert_eq!(external_zap_url("https://example.com/lnurlp/name"), None);
        assert_eq!(external_zap_url(""), None);
    }
}
