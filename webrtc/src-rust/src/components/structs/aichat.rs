use serde::{Deserialize, Serialize};

/// Request payload for sending a chat message to the AI.
#[derive(Debug, Deserialize)]
pub struct ChatRequest {
    /// The user's input message string.
    pub message: String,
    /// Optional field to specify which model to use.
    pub model: Option<String>,
}

/// Response payload containing the AI's reply.
#[derive(Debug, Serialize)]
pub struct ChatResponse {
    /// The generated text response from the AI model.
    pub response: String,
}
