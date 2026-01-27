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

/// Metadata used for digital signature
#[derive(Serialize, Deserialize, Debug)]
pub struct CustomMetadata {
    pubkey: String,
    pub tags: Vec<Vec<String>>

        // "pubkey": "userpubkey1",
        // "tags": [
        //     [
        //         "attr",
        //         "is_lawyer",
        //         "true"
        //     ],
        // ]
}

#[derive(Serialize, Deserialize, Debug)]
pub struct NostrEventPayload {
    pub kind: u32,
    pub created_at: u64,
    pub tags: Vec<Vec<String>>,
    pub content: String,
    pub pubkey: String,
} impl NostrEventPayload {

    /// Push lawyer metadata \["attr", "is_lawyer", "true"\] to event tags
    pub fn add_as_lawyer(&mut self) -> Result<String, Box<dyn std::error::Error>> {

        if !(self.kind >= 10000 && self.kind <= 20000) {
            return Err("Kind not set for custom metadata".into());
        }

        self.tags.push(vec!["attr".to_string(), "is_lawyer".to_string(), "true".to_string()]);
        Ok("Added as lawyer".to_string())
    }

    /// Returns a tuple (CustomMetadata, Signature) from an event with attributes and attestation in tags
    pub fn to_custom_metadata_struct_with_sig(&self) -> Result<(CustomMetadata, String), Box<dyn std::error::Error>> {
        let (attr, signature) = match self.extract_metadata() {
            Ok((attr, signature)) => (attr, signature),
            Err(e) => return Err(e)
        };
        return Ok((
            CustomMetadata {
                pubkey: self.pubkey.clone(),
                tags: attr
            },
            signature
        ))
    }
    /// Returns a tuple (Attribute Vector, Signature) from an event with attributes and attestation in tags
    pub fn extract_metadata(&self) -> Result<(Vec<Vec<String>>, String), Box<dyn std::error::Error>> {
        let mut metadata: Vec<Vec<String>> = vec![];
        let mut signature: String = "".to_string();
        for tag in self.tags.iter() {
            if tag[0] == "attr" {
                metadata.push(tag.clone());
            }
            else if tag[0] == "attestation" {
                signature = tag[2].to_string();
            }
            else {
                return Err(format!("Invalid attribute tag \"{}\"", tag[0].as_str()).into());
            }
        }

        Ok((metadata, signature))
    }

}

// JWT TOKEN
#[derive(Serialize, Deserialize, Debug)]
pub struct Claims {
    pub sub: String,
    pub user_id: i32,
    pub role: String,
    pub token_type: String,
    pub jti: Option<String>,
    pub exp: usize,
}

#[derive(Serialize, Deserialize)]
pub struct UserInfo {
    pub id: i32,
    pub npub: String,
    pub is_lawyer: bool
}

#[derive(Serialize, Deserialize)]
pub struct LawyerInfo {
    pub id: i32,
    pub npub: String,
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

#[derive(Serialize, Deserialize)]
pub struct DocSigning {
    pub key_file: String
}


#[cfg(test)]
mod tests {
    use nostr::{event::kind, types::metadata};

    use super::*;

    #[test]
    fn test_add_attr() {
        let mut event: NostrEventPayload = NostrEventPayload{
            kind: 1,
            created_at: 123,
            tags: vec![],
            content: "".to_string(),
            pubkey: "public key".to_string(),
        };
        event.add_as_lawyer();
    
        println!("{:?}",event);

        

        // let metadata_tag: MetadataTag = serde_json::from_str(json).unwrap();

        println!("event: {:?}", event);
    }
}