

const response = await axios.post(    
"http://localhost:6969/api/login",
{
    nsec: privKey,
},
{ withCredentials: true }
);

console.log(response.data);

pub async fn login(
    pool: web::Data<sqlx::PgPool>,
    form: web::Json<LoginRequest>,
) -> impl Responder {
    println!("Login attempt...");
    let keys = match Keys::parse(&form.nsec) {
        Ok(k) => k,
        Err(e) => {
            eprintln!("Invalid private key: {:?}", e);
            return HttpResponse::Unauthorized().body("Invalid private key.");
        }
    };

    let pubkey_bech32 = match keys.public_key().to_bech32() {
        Ok(pk) => pk,
        Err(e) => {
            eprintln!("Failed to derive public key: {:?}", e);
            return HttpResponse::InternalServerError().body("Internal error.");
        }
    };

    println!("Derived public key (npub): {}", pubkey_bech32);

    // Query user by public key
    let result = sqlx::query!(
        "SELECT id, npub FROM users WHERE npub = $1",
        pubkey_bech32
    )
    .fetch_one(pool.get_ref())
    .await;

    println!("{:?}", result);

    match result {
        Ok(user) => {
            if let Some(stored_npub) = user.npub.as_ref() {
                if pubkey_bech32 == *stored_npub {
                    // Update room active flag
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
                                .secure(false) // set to `true` in production with HTTPS
                                .expires(OffsetDateTime::now_utc() + Duration::hours(1))
                                .finish();

                            HttpResponse::Ok()
                                .cookie(cookie)
                                .json(serde_json::json!({ "message": "Login successful" }))
                        }
                        Err(e) => {
                            eprintln!("JWT error: {:?}", e);
                            HttpResponse::InternalServerError().body("Failed to generate token.")
                        }
                    }
                } else {
                    HttpResponse::Unauthorized().body("Invalid credentials.")
                }
            } else {
                HttpResponse::Unauthorized().body("User has no public key.")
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