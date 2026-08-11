use actix_web::{web, HttpResponse};
use reqwest::Client;
use tracing::{debug, error};

use crate::components::errors::ApiError;
use crate::components::structs::aichat::{ChatRequest, ChatResponse};

/// Actix-web handler for AI chat requests.
///
/// It currently initializes an empty conversation history, sends the user message to the AI,
/// and returns the model's response in a `ChatResponse` JSON.
pub async fn handle_chat(chat_req: web::Json<ChatRequest>) -> Result<HttpResponse, ApiError> {
    // In a real app, history should be stored persistently (DB, in-memory, Yjs, etc.)
    // For now, just start empty for each request.
    let conversation_history: Vec<String> = Vec::new();

    // Send message & history to AI
    let response = query(&chat_req.message, &conversation_history).await?;

    Ok(HttpResponse::Ok().json(ChatResponse { response }))
}

/// Communicates with the local Ollama API to generate a response.
///
/// Takes the current `input` and `history`, builds a prompt, and POSTs it to the
/// predefined Ollama endpoint. Returns the generated text or an upstream error.
pub async fn query(input: &str, history: &[String]) -> Result<String, ApiError> {
    let client = Client::new();

    debug!(
        history = %history.join("\n"),
        input,
        "[ai_chat] sending prompt to Ollama"
    );

    // Build prompt without duplicating the latest user message
    let mut prompt_parts = Vec::new();
    if !history.is_empty() {
        prompt_parts.push(format!("Conversation history:\n{}", history.join("\n")));
    }
    prompt_parts.push(format!("User: {}", input));
    prompt_parts.push("AI:".to_string());

    let prompt = prompt_parts.join("\n");

    let response = client
        .post("http://192.168.1.74:11434/api/generate")
        .json(&serde_json::json!({
            "model": "gemma3:12b",
            "prompt": prompt,
            "stream": false
        }))
        .send()
        .await
        .map_err(|e| {
            error!(error = ?e, "[ai_chat] request to Ollama failed");
            ApiError::Upstream("Could not reach the AI service.".to_string())
        })?;

    let text = response.text().await.map_err(|e| {
        error!(error = ?e, "[ai_chat] failed to read Ollama response body");
        ApiError::Upstream("Invalid response from the AI service.".to_string())
    })?;
    let json_resp: serde_json::Value = serde_json::from_str(&text).map_err(|e| {
        error!(error = ?e, "[ai_chat] failed to parse Ollama response as JSON");
        ApiError::Upstream("Invalid response from the AI service.".to_string())
    })?;
    json_resp["response"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| {
            error!("[ai_chat] Ollama response missing \"response\" field");
            ApiError::Upstream("Invalid response from the AI service.".to_string())
        })
}

