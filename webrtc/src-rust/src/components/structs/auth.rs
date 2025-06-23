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
    pub credentials: Credentials
} 

// JWT TOKEN
#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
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
    pub error: Option<serde_json::Value>, 
}

#[derive(Deserialize)]
pub struct InnerData {
    pub access_token: String,
}
