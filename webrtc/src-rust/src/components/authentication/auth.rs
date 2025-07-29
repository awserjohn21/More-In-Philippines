
use actix_web::{web, HttpResponse, Responder, HttpRequest};
use bcrypt::{hash, verify};
use jsonwebtoken::{encode, EncodingKey, Header, decode, DecodingKey, Validation};
use chrono;
use dotenv::dotenv;
use std::env;
use actix_web::cookie::{Cookie, SameSite, time::{OffsetDateTime, Duration}};
use bardecoder::{default_decoder};
use reqwest::Client;
use rand::Rng;
use base64::{engine::general_purpose, Engine as _};


use crate::components::structs::auth::{Base64Request, VerificationResponse, Claims, InnerData, LoginRequest, OuterResponse, Payload, SignupRequest}; 
use crate::components::database::database_query::create_room_for_user;

// =================Signup==================
pub async fn register_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<SignupRequest>,
) -> impl Responder {
    let creds = &form.credentials;
    let hashed = hash(&creds.password, 10).unwrap();

    let user_result = sqlx::query!(
        "INSERT INTO users (name, email, password) VALUES ($1, $2, $3) RETURNING id, name",
        form.name,
        creds.email,
        hashed
    )
    .fetch_one(pool.get_ref())
    .await;

    match user_result {
        Ok(user) => {
            if let Err(e) = create_room_for_user(pool.get_ref(), user.id, &user.name).await {
                eprintln!("Room creation failed: {:?}", e);
                return HttpResponse::InternalServerError().body("User created, but failed to create room.");
            }

            HttpResponse::Ok().json(serde_json::json!({
                "message": "User and room registered successfully.",
                "user_id": user.id,
                "user_name": user.name
            }))
        }
        Err(e) => {
            eprintln!("User registration failed: {:?}", e);
            HttpResponse::InternalServerError().body("Failed to register user.")
        }
    }
}


// ====================JWT TOKEN===================
fn create_jwt(user_id: i32 ) -> Result<String, jsonwebtoken::errors::Error> {
    dotenv().ok();
    let jwt_secret_key = env::var("JWT_SECRET").expect("JWT_SECRET not set");

    let expiration = chrono::Utc::now()
        .checked_add_signed(chrono::Duration::hours(1))
        .unwrap()
        .timestamp() as usize;

    let claims = Claims {
        sub: user_id,
        role: "admin".to_string(),
        exp: expiration,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret_key.as_bytes()),
    )
}


// ===============Login==============
pub async fn login_user(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<LoginRequest>,
) -> impl Responder {
    println!("Login attempt...");
    let creds = &form.credentials;
    println!("Login attempt: {}", creds.email);
    let result = sqlx::query!(
        "SELECT id, email, password FROM users WHERE email = $1",
        creds.email
    )
    .fetch_one(pool.get_ref())
    .await;

    println!("{:?}", result);
    match result {
        Ok(user) => {
            match verify(&creds.password, &user.password) {
                Ok(true) => {

                    let room_result = sqlx::query!(
                        "UPDATE rooms SET active = TRUE WHERE room_id = $1",
                        user.id
                    )
                    .execute(pool.get_ref())
                    .await;

                    if let Err(e) = room_result {
                        eprintln!("Failed to update room_info.active: {:?}", e);
                        return HttpResponse::InternalServerError()
                            .body("Failed to update active status.");
                    }
                    // Generate JWT
                    match create_jwt(user.id) {
                        Ok(token) => {
                            let cookie = Cookie::build("auth_token", token)
                                .path("/")
                                .http_only(true)
                                .same_site(SameSite::Lax)
                                .secure(false) // set to `true` in production (HTTPS)
                                .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                                .finish();

                            HttpResponse::Ok()
                                .cookie(cookie)
                                .json(serde_json::json!({ "message": "Login successful" }))
                        },
                        Err(e) => {
                            eprintln!("JWT error: {:?}", e);
                            HttpResponse::InternalServerError().body("Failed to generate token.")
                        }
                    }
                }
                _ => HttpResponse::Unauthorized().body("Invalid credentials."),
            }
        }
        Err(sqlx::Error::RowNotFound) => {
            HttpResponse::Unauthorized().body("Invalid credentials.")
        }
        Err(e) => {
            eprintln!("Login DB error: {:?}", e);
            HttpResponse::InternalServerError().body("Server error.")
        }
    }
}

pub async fn logout_user(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    // Use check_auth to extract user claims
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Unauthorized if token is missing/invalid
    };

    // Use claims.sub (user_id) to deactivate the room
    let result = sqlx::query!(
        "UPDATE rooms SET active = FALSE WHERE room_id = $1",
        claims.sub
    )
    .execute(pool.get_ref())
    .await;

    if let Err(e) = result {
        eprintln!("DB error while setting active to false: {:?}", e);
        return HttpResponse::InternalServerError()
            .body("Failed to update user status.");
    }

    let end_cookie = Cookie::build("auth_token", "")
        .path("/")
        .http_only(true)
        .secure(false)
        .max_age(Duration::seconds(0))
        .finish();

    HttpResponse::Ok()
        .cookie(end_cookie)
        .json(serde_json::json!({ "message": "Logout successful" }))
}


// ==============Check/Verify JWT Cookies==============
pub fn check_auth(req: &HttpRequest) -> Result<Claims, actix_web::HttpResponse> {
    let cookie = match req.cookie("auth_token") {
        Some(c) => c,
        None => return Err(actix_web::HttpResponse::Unauthorized().body("No auth token")),
    };

    let secret = std::env::var("JWT_SECRET").unwrap_or_else(|_| "secret".into());

    let claims = match decode::<Claims>(
        cookie.value(),
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(token) => token.claims,
        Err(_) => return Err(actix_web::HttpResponse::Unauthorized().body("Invalid token")),
    };

    Ok(claims)
}

pub async fn verify_token(req: HttpRequest) -> impl Responder {
    let claims = match check_auth(&req) {
        Ok(claims) => claims,
        Err(resp) => return resp, // Early return with error response
    };

    HttpResponse::Ok().json(serde_json::json!({
        "message": "Authorized access",
        "user_id": claims.sub,
        "role": claims.role
    }))
}

// ===============QR ID Verfication===============
fn decode_qr(base64_str: &str) -> Result<String, Box<dyn std::error::Error>> {
    println!("Striping base64 prefix...");

    let base64_data = base64_str
        .strip_prefix("data:image/jpeg;base64,")
        .unwrap_or(base64_str);

    println!("Decoding QR code: {}", base64_data);

    let decoded_data = general_purpose::STANDARD.decode(base64_data).unwrap();
    let img = image::load_from_memory(&decoded_data)?.to_rgba8();

    let decoder = default_decoder();
    let results = decoder.decode(&img);

    for result in results {
        match result {
            Ok(text) => {
                if text.starts_with("https://admin.myibp.ph/verify/user?id=") {
                    return Ok(text);
                } else {
                    eprintln!("Invalid QR code URL: {}", text);
                }
            }
            Err(e) => eprintln!("Failed to decode: {}", e),
        }
    }

    Err("No valid QR code found".into())
}

fn generate_5_digits() -> u64 {
    let mut rng = rand::thread_rng();
    rng.gen_range(10000..99999)
}

async fn request_api() -> Result<String, Box<dyn std::error::Error>> {
    println!("Requesting API...");

    let id = generate_5_digits();

    let client = Client::new();

    let payload = Payload {
        user_id: id,
        uri: "access".to_string(),
        action: "generate-token".to_string(),
    };

    let api_url = "https://www.myibp.ph/rest-api";

    let response = client
        .post(api_url)
        .form(&payload)  // <-- just switch from .json() to .form()
        .send()
        .await?;

    if response.status().is_success() {
        let body = response.text().await?;

        let outer: OuterResponse = serde_json::from_str(&body)?;
        let inner: InnerData = serde_json::from_str(&outer.data)?;

        Ok(inner.access_token)
    } else {
        Err(format!("Request failed with status: {}", response.status()).into())
    }

}

pub async fn verify_id(req: web::Json<Base64Request>) -> impl Responder {
    println!("Verifying ID...");

    let base_url = match decode_qr(&req.data) {
        Ok(url) => url,
        Err(e) => return HttpResponse::BadRequest().body(format!("QR decode error: {}", e)),
    };

    let key = match request_api().await {
        Ok(k) => k,
        Err(e) => return HttpResponse::InternalServerError().body(format!("API key error: {}", e)),
    };

    let client = Client::new();
    let response = match client.get(base_url).query(&[("key", key)]).send().await {
        Ok(res) => res,
        Err(e) => return HttpResponse::BadGateway().body(format!("Request error: {}", e)),
    };

    match response.status().as_u16() {
        200 => HttpResponse::Ok().json(VerificationResponse { valid: true }),
        404 => HttpResponse::Ok().json(VerificationResponse { valid: false }),
        other => HttpResponse::InternalServerError()
            .body(format!("Unexpected status code: {}", other)),
    }
}

