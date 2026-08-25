use reqwest::Client;
use scraper::{Html, Selector};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use strsim::jaro_winkler;
use tracing::{info, warn};

/// Check if a country has a dedicated integration (e.g. Philippines via IBP).
pub fn is_covered_by_dedicated_integration(country: &str) -> bool {
    let normalized = country.trim().to_uppercase();
    matches!(
        normalized.as_str(),
        "PH" | "PHL" | "PHILIPPINES" | "REPUBLIC OF THE PHILIPPINES"
    )
}

/// Standard browser User-Agent. DuckDuckGo's HTML search endpoint serves an empty
/// results page for unrecognized/custom User-Agent strings.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/// Builds a timeout-bounded HTTP client with a browser User-Agent.
pub fn build_http_client() -> Result<Client, reqwest::Error> {
    Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(USER_AGENT)
        .build()
}

/// Minimum spacing enforced between outbound requests made by this module.
const MIN_REQUEST_INTERVAL: Duration = Duration::from_millis(750);

fn rate_limiter() -> &'static Mutex<Instant> {
    static LIMITER: OnceLock<Mutex<Instant>> = OnceLock::new();
    LIMITER.get_or_init(|| Mutex::new(Instant::now() - MIN_REQUEST_INTERVAL))
}

/// Waits until at least `MIN_REQUEST_INTERVAL` has passed since the last outbound request.
async fn throttle() {
    let wait = {
        let mut last = rate_limiter()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let now = Instant::now();
        let elapsed = now.duration_since(*last);
        let wait = MIN_REQUEST_INTERVAL.saturating_sub(elapsed);
        *last = now + wait;
        wait
    };
    if !wait.is_zero() {
        tokio::time::sleep(wait).await;
    }
}

/// Attempts per outbound request before giving up.
const MAX_FETCH_ATTEMPTS: u32 = 3;

/// Rate-limited, retrying GET that returns response body as text.
async fn throttled_get_text(client: &Client, url: &str) -> Option<String> {
    for attempt in 1..=MAX_FETCH_ATTEMPTS {
        throttle().await;
        match client.get(url).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(body) => return Some(body),
                Err(e) => warn!(url, attempt, error = ?e, "Failed to read response body"),
            },
            Ok(resp) => {
                warn!(url, attempt, status = %resp.status(), "Non-success status fetching page");
            }
            Err(e) => warn!(url, attempt, error = ?e, "Request error fetching page"),
        }
        if attempt < MAX_FETCH_ATTEMPTS {
            tokio::time::sleep(Duration::from_millis(300 * attempt as u64)).await;
        }
    }
    None
}

/// Extracted structure-agnostic signals from an HTML document.
#[derive(Debug, Clone, Default)]
pub struct PageSignals {
    pub title: String,
    pub meta_description: String,
    pub headings: Vec<String>,
}

/// Extracts title, meta description (or og:description), and top-level h1/h2 headings from raw HTML.
pub fn extract_structure_agnostic_signals(html: &str) -> PageSignals {
    let document = Html::parse_document(html);
    let mut signals = PageSignals::default();

    // Extract <title>
    if let Ok(title_selector) = Selector::parse("title") {
        if let Some(element) = document.select(&title_selector).next() {
            signals.title = element
                .text()
                .collect::<Vec<_>>()
                .join(" ")
                .trim()
                .to_string();
        }
    }

    // Extract <meta name="description"> or <meta property="og:description">
    if let Ok(meta_selector) =
        Selector::parse("meta[name='description'], meta[property='og:description']")
    {
        for element in document.select(&meta_selector) {
            if let Some(content) = element.value().attr("content") {
                if !content.trim().is_empty() {
                    signals.meta_description = content.trim().to_string();
                    break;
                }
            }
        }
    }

    // Extract <h1> and <h2> headings
    if let Ok(heading_selector) = Selector::parse("h1, h2") {
        for element in document.select(&heading_selector) {
            let heading_text = element
                .text()
                .collect::<Vec<_>>()
                .join(" ")
                .trim()
                .to_string();
            if !heading_text.is_empty() {
                signals.headings.push(heading_text);
            }
        }
    }

    signals
}

/// Normalizes strings for matching by converting to lowercase and stripping non-alphanumeric chars.
fn normalize_string(input: &str) -> String {
    input
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c.is_whitespace() {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fuzzy matches a target name against extracted page signals using token-level similarity.
/// Returns a confidence score between 0.0 and 1.0.
pub fn fuzzy_match_name(target_name: &str, signals: &PageSignals) -> f64 {
    let norm_target = normalize_string(target_name);
    if norm_target.is_empty() {
        return 0.0;
    }

    let target_tokens: Vec<&str> = norm_target.split_whitespace().collect();
    if target_tokens.is_empty() {
        return 0.0;
    }

    let mut candidate_texts = Vec::new();
    if !signals.title.is_empty() {
        candidate_texts.push(normalize_string(&signals.title));
    }
    if !signals.meta_description.is_empty() {
        candidate_texts.push(normalize_string(&signals.meta_description));
    }
    for h in &signals.headings {
        if !h.is_empty() {
            candidate_texts.push(normalize_string(h));
        }
    }

    let mut max_score: f64 = 0.0;

    for candidate in &candidate_texts {
        let candidate_words: Vec<&str> = candidate.split_whitespace().collect();
        if candidate_words.is_empty() {
            continue;
        }

        let mut matched_token_scores = Vec::new();
        for &t_token in &target_tokens {
            let mut best_token_jw: f64 = 0.0;
            for &c_word in &candidate_words {
                let score = jaro_winkler(t_token, c_word);
                if score > best_token_jw {
                    best_token_jw = score;
                }
            }
            if best_token_jw >= 0.85 {
                matched_token_scores.push(best_token_jw);
            }
        }

        let token_ratio = matched_token_scores.len() as f64 / target_tokens.len() as f64;
        let score = if token_ratio == 1.0 {
            let avg_score: f64 =
                matched_token_scores.iter().sum::<f64>() / matched_token_scores.len() as f64;
            avg_score
        } else if token_ratio >= 0.5 {
            let avg_score: f64 =
                matched_token_scores.iter().sum::<f64>() / matched_token_scores.len() as f64;
            token_ratio * avg_score
        } else {
            0.0
        };

        if score > max_score {
            max_score = score;
        }
    }

    max_score
}

/// Generic verification outcome.
#[derive(Debug, Clone)]
pub struct GenericVerificationResult {
    pub matched: bool,
    pub confidence: f64,
    pub source_url: Option<String>,
}

/// Scrapes a target URL (rate-limited, retried) and evaluates fuzzy name matching.
pub async fn verify_url(client: &Client, url: &str, name: &str) -> Option<f64> {
    let body = throttled_get_text(client, url).await?;
    let signals = extract_structure_agnostic_signals(&body);
    Some(fuzzy_match_name(name, &signals))
}

/// Maximum number of search-derived candidate pages to scrape per lawyer.
const SEARCH_RESULT_LIMIT: usize = 5;

/// DuckDuckGo's no-JS HTML result markup link selector.
const DDG_RESULT_LINK_SELECTOR: &str = "a.result__a";

/// Extracts and decodes real target URLs out of DuckDuckGo HTML results page.
fn extract_candidate_urls_from_ddg_html(html: &str, limit: usize) -> Vec<String> {
    let document = Html::parse_document(html);
    let mut urls = Vec::new();

    if let Ok(selector) = Selector::parse(DDG_RESULT_LINK_SELECTOR) {
        for element in document.select(&selector) {
            if urls.len() >= limit {
                break;
            }
            if let Some(href) = element.value().attr("href") {
                if let Some(target) = decode_ddg_redirect(href) {
                    if !is_sponsored_or_redirect_url(&target) {
                        urls.push(target);
                    }
                }
            }
        }
    }

    urls
}

/// True if a decoded search-result target is itself a DuckDuckGo redirect/ad-click URL.
fn is_sponsored_or_redirect_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.contains("duckduckgo.com") || lower.contains("bing.com/aclick") || lower.contains("/y.js")
}

/// Decodes DuckDuckGo redirect href into real target URL.
fn decode_ddg_redirect(href: &str) -> Option<String> {
    let query_start = href.find("uddg=")? + "uddg=".len();
    let rest = &href[query_start..];
    let end = rest.find('&').unwrap_or(rest.len());
    urlencoding::decode(&rest[..end])
        .ok()
        .map(|s| s.into_owned())
}

/// Searches for candidate pages matching a lawyer's name and country.
async fn search_candidate_urls(client: &Client, name: &str, country: &str) -> Vec<String> {
    let query = format!("{name} lawyer attorney bar association {country}");
    let mut last_error: Option<String> = None;

    for attempt in 1..=MAX_FETCH_ATTEMPTS {
        throttle().await;
        let outcome = client
            .get("https://html.duckduckgo.com/html/")
            .query(&[("q", query.as_str())])
            .send()
            .await;

        match outcome {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(body) => {
                    return extract_candidate_urls_from_ddg_html(&body, SEARCH_RESULT_LIMIT)
                }
                Err(e) => last_error = Some(e.to_string()),
            },
            Ok(resp) => last_error = Some(format!("status {}", resp.status())),
            Err(e) => last_error = Some(e.to_string()),
        }

        if attempt < MAX_FETCH_ATTEMPTS {
            tokio::time::sleep(Duration::from_millis(300 * attempt as u64)).await;
        }
    }

    warn!(name, country, error = ?last_error, "Web search for lawyer candidate pages failed after retries");
    Vec::new()
}

/// Performs generic web verification for non-PH lawyers.
pub async fn verify_generic_lawyer(
    name: &str,
    country: &str,
    registry_website: Option<&str>,
) -> GenericVerificationResult {
    let client = match build_http_client() {
        Ok(c) => c,
        Err(e) => {
            warn!(error = ?e, "Failed to build HTTP client for lawyer verification");
            return GenericVerificationResult {
                matched: false,
                confidence: 0.0,
                source_url: None,
            };
        }
    };

    let mut best_confidence: f64 = 0.0;
    let mut best_url: Option<String> = None;

    // Check user-provided registry website first if supplied
    if let Some(url) = registry_website {
        let trimmed_url = url.trim();
        if !trimmed_url.is_empty()
            && (trimmed_url.starts_with("http://") || trimmed_url.starts_with("https://"))
        {
            if let Some(conf) = verify_url(&client, trimmed_url, name).await {
                info!(
                    url = trimmed_url,
                    confidence = conf,
                    "Scraped user-provided lawyer registry website"
                );
                if conf > best_confidence {
                    best_confidence = conf;
                    best_url = Some(trimmed_url.to_string());
                }
            }
        }
    }

    // Fall back to web search for candidate pages
    for candidate_url in search_candidate_urls(&client, name, country).await {
        if let Some(conf) = verify_url(&client, &candidate_url, name).await {
            info!(
                url = candidate_url,
                confidence = conf,
                "Scraped search-derived candidate page"
            );
            if conf > best_confidence {
                best_confidence = conf;
                best_url = Some(candidate_url);
            }
        }
    }

    // Threshold for matching: default 0.70 confidence
    let threshold: f64 = std::env::var("LAWYER_VERIFICATION_MATCH_THRESHOLD")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0.70);
    let matched = best_confidence >= threshold;

    GenericVerificationResult {
        matched,
        confidence: best_confidence,
        source_url: best_url,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_covered_by_dedicated_integration() {
        assert!(is_covered_by_dedicated_integration("PH"));
        assert!(is_covered_by_dedicated_integration("Philippines"));
        assert!(is_covered_by_dedicated_integration("philippines"));
        assert!(is_covered_by_dedicated_integration("PHL"));
        assert!(!is_covered_by_dedicated_integration("Kenya"));
        assert!(!is_covered_by_dedicated_integration("United States"));
    }

    #[test]
    fn test_extract_structure_agnostic_signals() {
        let html = r#"
            <!DOCTYPE html>
            <html>
            <head>
                <title>John Doe - Legal Directory & Bar Registry</title>
                <meta name="description" content="Official directory profile for Advocate John Doe practising law in Nairobi.">
            </head>
            <body>
                <h1>Advocate John Doe</h1>
                <h2>Member Status: Active</h2>
            </body>
            </html>
        "#;

        let signals = extract_structure_agnostic_signals(html);
        assert_eq!(signals.title, "John Doe - Legal Directory & Bar Registry");
        assert_eq!(
            signals.meta_description,
            "Official directory profile for Advocate John Doe practising law in Nairobi."
        );
        assert_eq!(
            signals.headings,
            vec!["Advocate John Doe", "Member Status: Active"]
        );
    }

    #[test]
    fn test_fuzzy_match_name_exact_and_partial() {
        let html = r#"
            <html>
            <head><title>Attorney Jane Smith Profile</title></head>
            <body><h1>Jane Smith</h1></body>
            </html>
        "#;
        let signals = extract_structure_agnostic_signals(html);

        let exact_score = fuzzy_match_name("Jane Smith", &signals);
        assert!(
            exact_score >= 0.85,
            "Expected high confidence score for exact match, got {}",
            exact_score
        );

        let partial_score = fuzzy_match_name("Jane Alice Smith", &signals);
        assert!(
            partial_score >= 0.50,
            "Expected moderate confidence score for partial name match, got {}",
            partial_score
        );

        let no_match_score = fuzzy_match_name("Robert Johnson", &signals);
        assert!(
            no_match_score < 0.50,
            "Expected low score for non-matching name, got {}",
            no_match_score
        );
    }

    #[test]
    fn test_decode_ddg_redirect() {
        let href = "//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww%2Eexample%2Ecom%2Fprofile%2Fjane%2Dsmith&rut=abc123";
        let decoded = decode_ddg_redirect(href).expect("should decode a valid uddg redirect");
        assert_eq!(decoded, "https://www.example.com/profile/jane-smith");

        assert!(decode_ddg_redirect("//duckduckgo.com/l/?rut=abc123").is_none());
    }

    #[test]
    fn test_extract_candidate_urls_from_ddg_html() {
        let html = r#"
            <html><body>
                <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fbar%2Eexample%2Eorg%2Fjohn&rut=1">John Doe - Bar Registry</a>
                <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fother%2Eexample%2Eorg%2Fjohn&rut=2">John Doe - Other Directory</a>
                <a class="result__snippet" href="/y.js?ad">Unrelated ad link</a>
            </body></html>
        "#;
        let urls = extract_candidate_urls_from_ddg_html(html, 3);
        assert_eq!(
            urls,
            vec![
                "https://bar.example.org/john".to_string(),
                "https://other.example.org/john".to_string(),
            ]
        );

        let limited = extract_candidate_urls_from_ddg_html(html, 1);
        assert_eq!(limited.len(), 1);
    }

    #[test]
    fn test_extract_candidate_urls_skips_sponsored_results() {
        let html = r#"
            <html><body>
                <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fduckduckgo%2Ecom%2Fy%2Ejs%3Fad_domain%3Dexample%2Ecom&rut=1">Sponsored</a>
                <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen%2Ewikipedia%2Eorg%2Fwiki%2FJane_Smith&rut=2">Jane Smith - Wikipedia</a>
            </body></html>
        "#;
        let urls = extract_candidate_urls_from_ddg_html(html, 5);
        assert_eq!(
            urls,
            vec!["https://en.wikipedia.org/wiki/Jane_Smith".to_string()]
        );
    }

    #[tokio::test]
    #[ignore]
    async fn manual_verify_generic_lawyer_end_to_end() {
        let result = verify_generic_lawyer("Barack Obama", "United States", None).await;
        println!("{:?}", result);
        assert!((0.0..=1.0).contains(&result.confidence));
        assert_eq!(result.matched, result.confidence >= 0.70);
    }
}
