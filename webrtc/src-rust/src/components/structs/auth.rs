use std::collections::HashMap;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};


// Login & Signup


#[derive(Deserialize)]
pub struct SignupRequest {
    pub npub: String,
    pub is_lawyer: bool
}

#[derive(Deserialize)]
pub struct LoginRequest {
    // pub credentials: Option<Credentials>,
    pub nsec: String,
    
} 

#[derive(Deserialize)]
pub struct VerifyLoginRequest {
    pub npub: String,
    pub signature: String,
    pub event: NostrEventPayload,
}

#[derive(Deserialize)]
pub struct PromotionRequest {
    pub npub: String,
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
#[derive(Deserialize)]
pub struct NostrEventPayload {
    pub kind: u32,
    pub created_at: u64,
    pub tags: Vec<Vec<String>>,
    pub content: String,
    pub pubkey: String,
}

// JWT TOKEN
#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub user_id: i32,
    pub role: String,
    pub exp: usize,
}

#[derive(Serialize, Deserialize)]
pub struct UserInfo {
    pub id: i32,
    pub npub: String,
    pub is_lawyer: bool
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
