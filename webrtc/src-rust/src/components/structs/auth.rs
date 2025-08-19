use std::collections::HashMap;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};


// Login & Signup
#[derive(Deserialize)]
pub struct Credentials {
    pub email: String,
    pub password: String,
}

#[derive(Deserialize)]
pub struct SignupRequest {
    pub name: String,
    pub credentials: Credentials,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    // pub credentials: Option<Credentials>,
    pub nsec: String,
    
} 

#[derive(Deserialize)]
pub struct VerifyLoginRequest {
    pub npub: String,
    pub signature: String
}

#[derive(Deserialize)]
pub struct ChallengeQuery {
    pub npub: String
}

#[derive(Deserialize)]
pub struct ChallengeStore {
    pub challenges: Mutex<HashMap<String, String>>
}


impl ChallengeStore {
    pub fn new() -> Self {
        Self {
            challenges: Mutex::new(HashMap::new()),
        }
    }
}
// #[derive(Deserialize)]
// pub struct NostrEvents {
//     pub id: String,
//     pub pubkey: String,
//     pub sig: String,
//     pub kind: u32,
//     pub created_at: i64,
//     pub tags: Vec<Vec<String>>,
//     pub content: String,
// }

// JWT TOKEN
#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub sub: i32,
    pub role: String,
    pub exp: usize,
}

#[derive(Serialize, Deserialize)]
pub struct UserInfo {
    pub id: i32,
    pub name: String,
    pub email: String    
}

// QR Verfication
#[derive(Deserialize)]
pub struct Base64Request {
    pub data: String,
}

#[derive(Serialize)]
pub struct VerificationResponse {
    pub valid: bool,
}

#[derive(Serialize)]
pub struct Payload {
    pub user_id: u64,
    pub uri: String,
    pub action: String,
}

#[derive(Deserialize)]
pub struct OuterResponse {
    pub data: String, 
}

#[derive(Deserialize)]
pub struct InnerData {
    pub access_token: String,
}
