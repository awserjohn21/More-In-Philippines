//! The website's "download the app" link for MoreInLaw on Android. Goes wrong as the download
//! not starting, "You have downloaded MoreInLaw several times today" shown to someone who did
//! not, or "Downloads are paused for today" on a quiet day.
//!
//! This runs when a visitor taps the download button. The APK (about 2.9 GB, the AI model
//! inside) lives in private R2 storage. There is no public address for it: this
//! handler gives each visitor a link signed for 6 hours, so a copied link stops working and
//! nobody can make us pay by downloading it over and over.
//!
//! Limits, counted over the last 24 hours in `app_download_links`: 5 links per visitor and
//! 1,000 for the whole site. The site cap is the cost ceiling: even with 20 requests per
//! link for resumed downloads it stays far inside R2's 10 million free requests a month, and
//! R2 never charges for the bytes sent. Visitors are counted by a salted hash, never the raw
//! address.
//!
//! No Amazon (AWS) is involved. `aws-sdk-s3` is only a client for the S3 file-storage
//! standard, which R2 speaks; AD already uses it the same way for Google Cloud Storage.
//! Every request here goes to R2.

use std::time::Duration;

use actix_web::{http::header, web, HttpRequest, HttpResponse};
use aws_sdk_s3::config::{BehaviorVersion, Credentials, Region};
use aws_sdk_s3::presigning::PresigningConfig;
use aws_sdk_s3::Client;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tracing::{error, info, warn};

use crate::components::authentication::global_auth::jwt_secret;

pub const PER_VISITOR_PER_DAY: i64 = 5;
pub const SITE_PER_DAY: i64 = 1000;
/// Long enough for 2.9 GB on a slow connection, browser resumes included; a resume after it
/// expires fails and the visitor taps the button again.
const LINK_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const LATEST_APK: &str = "moreinlaw-android-latest.apk";

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Issue,
    TooManyForYou,
    PausedToday,
}

/// What to do with a request, given how many links this visitor and the whole site were given
/// in the last 24 hours.
pub fn decide(visitor_today: i64, site_today: i64) -> Decision {
    if site_today >= SITE_PER_DAY {
        Decision::PausedToday
    } else if visitor_today >= PER_VISITOR_PER_DAY {
        Decision::TooManyForYou
    } else {
        Decision::Issue
    }
}

/// The visitor's address. Caddy sits in front, so the peer is Caddy itself; Caddy puts the
/// real client last in `X-Forwarded-For` and drops what an untrusted client sent there.
fn visitor_ip(req: &HttpRequest) -> Option<String> {
    let forwarded = req
        .headers()
        .get("X-Forwarded-For")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .map(str::trim)
        .filter(|v| !v.is_empty());
    forwarded
        .map(str::to_string)
        .or_else(|| req.peer_addr().map(|a| a.ip().to_string()))
}

fn ip_hash(ip: &str, salt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(b"|app-download|");
    hasher.update(ip.as_bytes());
    hex::encode(hasher.finalize())
}

/// A client for R2 storage, or `None` until the `R2_*` settings are in the deploy
/// environment. Built by hand rather than with `aws_config::defaults`, which would also look
/// for Amazon credentials on the machine.
fn r2_client(account_id: &str, access_key: &str, secret_key: &str) -> Client {
    let config = aws_sdk_s3::config::Builder::new()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new("auto"))
        .endpoint_url(format!("https://{account_id}.r2.cloudflarestorage.com"))
        .force_path_style(true)
        .credentials_provider(Credentials::new(
            access_key, secret_key, None, None, "r2-env",
        ))
        .build();
    Client::from_conf(config)
}

fn r2_from_env() -> Option<(Client, String)> {
    let get = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let client = r2_client(
        &get("R2_ACCOUNT_ID")?,
        &get("R2_ACCESS_KEY_ID")?,
        &get("R2_SECRET_ACCESS_KEY")?,
    );
    Some((
        client,
        get("R2_BUCKET").unwrap_or_else(|| "moreinlaw-downloads".into()),
    ))
}

async fn signed_link(client: &Client, bucket: &str) -> Result<String, String> {
    let config = PresigningConfig::expires_in(LINK_TTL).map_err(|e| e.to_string())?;
    let request = client
        .get_object()
        .bucket(bucket)
        .key(LATEST_APK)
        .presigned(config)
        .await
        .map_err(|e| e.to_string())?;
    Ok(request.uri().to_string())
}

fn plain(status: actix_web::http::StatusCode, text: &str) -> HttpResponse {
    HttpResponse::build(status)
        .content_type("text/plain; charset=utf-8")
        .body(text.to_string())
}

/// GET /api/app/android: redirects to a 6-hour link for the latest MoreInLaw APK, or says in
/// plain words why not: this visitor's 5 a day are used, the site's 1,000 a day are used, or
/// the R2 settings are missing on the server.
pub async fn android_download(req: HttpRequest, pool: web::Data<PgPool>) -> HttpResponse {
    use actix_web::http::StatusCode;

    let Some((client, bucket)) = r2_from_env() else {
        warn!("[APP-DOWNLOAD] R2_* settings are missing; no link given");
        return plain(
            StatusCode::SERVICE_UNAVAILABLE,
            "The download is not available yet.",
        );
    };
    let visitor = ip_hash(&visitor_ip(&req).unwrap_or_default(), jwt_secret());

    let counts: Result<(i64, i64), sqlx::Error> = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE ip_hash = $1), count(*) \
         FROM app_download_links WHERE issued_at > now() - interval '1 day'",
    )
    .bind(&visitor)
    .fetch_one(pool.get_ref())
    .await;
    let (visitor_today, site_today) = match counts {
        Ok(counts) => counts,
        Err(e) => {
            error!(error = ?e, "[APP-DOWNLOAD] could not count today's links");
            return plain(
                StatusCode::SERVICE_UNAVAILABLE,
                "The download could not start. Try again in a minute.",
            );
        }
    };

    match decide(visitor_today, site_today) {
        Decision::PausedToday => {
            warn!("[APP-DOWNLOAD] site cap of {SITE_PER_DAY} reached; downloads paused");
            return plain(
                StatusCode::SERVICE_UNAVAILABLE,
                "Downloads are paused for today. Try again tomorrow.",
            );
        }
        Decision::TooManyForYou => {
            return plain(
                StatusCode::TOO_MANY_REQUESTS,
                "You have downloaded MoreInLaw several times today. Try again tomorrow.",
            );
        }
        Decision::Issue => {}
    }

    let link = match signed_link(&client, &bucket).await {
        Ok(link) => link,
        Err(e) => {
            error!(error = %e, "[APP-DOWNLOAD] could not sign the link");
            return plain(
                StatusCode::SERVICE_UNAVAILABLE,
                "The download could not start. Try again in a minute.",
            );
        }
    };
    // Counted only once a link exists, so a failure above never uses up a visitor's five.
    if let Err(e) = sqlx::query("INSERT INTO app_download_links (ip_hash) VALUES ($1)")
        .bind(&visitor)
        .execute(pool.get_ref())
        .await
    {
        error!(error = ?e, "[APP-DOWNLOAD] could not record the link; not giving it out");
        return plain(
            StatusCode::SERVICE_UNAVAILABLE,
            "The download could not start. Try again in a minute.",
        );
    }
    info!(
        "[APP-DOWNLOAD] issued (today {}/{SITE_PER_DAY})",
        site_today + 1
    );
    HttpResponse::Found()
        .insert_header((header::LOCATION, link))
        .insert_header((header::CACHE_CONTROL, "no-store"))
        .finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::test::TestRequest;

    #[test]
    fn a_visitor_gets_five_links_a_day() {
        assert_eq!(decide(4, 10), Decision::Issue);
        assert_eq!(decide(5, 10), Decision::TooManyForYou);
        assert_eq!(decide(0, 10), Decision::Issue);
    }

    #[test]
    fn the_site_stops_at_its_daily_cap_for_everyone() {
        assert_eq!(decide(0, SITE_PER_DAY - 1), Decision::Issue);
        assert_eq!(decide(0, SITE_PER_DAY), Decision::PausedToday);
        assert_eq!(decide(9, SITE_PER_DAY), Decision::PausedToday);
    }

    #[test]
    fn a_visitor_is_stored_as_a_hash_only() {
        let a = ip_hash("203.0.113.7", "salt");
        assert_eq!(a, ip_hash("203.0.113.7", "salt"));
        assert_ne!(a, ip_hash("203.0.113.8", "salt"));
        assert_ne!(a, ip_hash("203.0.113.7", "other"));
        assert!(!a.contains("203.0.113.7"));
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn the_visitor_is_the_address_caddy_added() {
        let req = TestRequest::default()
            .insert_header(("X-Forwarded-For", "198.51.100.1, 203.0.113.7"))
            .peer_addr("172.18.0.5:1234".parse().unwrap())
            .to_http_request();
        assert_eq!(visitor_ip(&req).as_deref(), Some("203.0.113.7"));

        let direct = TestRequest::default()
            .peer_addr("203.0.113.9:1234".parse().unwrap())
            .to_http_request();
        assert_eq!(visitor_ip(&direct).as_deref(), Some("203.0.113.9"));
    }

    #[tokio::test]
    async fn the_link_is_signed_for_six_hours_on_r2() {
        let client = r2_client("acct123", "test-key", "test-secret");
        let link = signed_link(&client, "moreinlaw-downloads").await.unwrap();
        assert!(
            link.starts_with("https://acct123.r2.cloudflarestorage.com/moreinlaw-downloads/moreinlaw-android-latest.apk?"),
            "{link}"
        );
        assert!(link.contains("X-Amz-Expires=21600"), "{link}");
        assert!(link.contains("X-Amz-Signature="), "{link}");
        assert!(!link.contains("amazonaws.com"), "{link}");
    }
}
