use actix_web::{web, HttpResponse, Responder};
use reqwest::Client;

use crate::components::structs::aichat::{ChatRequest, ChatResponse};

/// Actix-web handler for AI chat requests.
///
/// It currently initializes an empty conversation history, sends the user message to the AI,
/// and returns the model's response in a `ChatResponse` JSON.
pub async fn handle_chat(chat_req: web::Json<ChatRequest>) -> impl Responder {
    // In a real app, history should be stored persistently (DB, in-memory, Yjs, etc.)
    // For now, just start empty for each request.
    let conversation_history: Vec<String> = Vec::new();

    // Send message & history to AI
    let response = query(&chat_req.message, &conversation_history).await;

    HttpResponse::Ok().json(ChatResponse { response })
}

/// Communicates with the local Ollama API to generate a response.
///
/// Takes the current `input` and `history`, builds a prompt, and POSTs it to the
/// predefined Ollama endpoint. Returns the generated text or an error message.
pub async fn query(input: &str, history: &[String]) -> String {
    let client = Client::new();

    println!(
        " ***----- HISTORY START -----*** \n {} \n ***----- HISTORY END -----*** \n\nUser: {}\n",
        history.join("\n"),
        input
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
        .await;

    match response {
        Ok(resp) => {
            let text = resp
                .text()
                .await
                .unwrap_or_else(|_| "Invalid response".to_string());
            let json_resp: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
            json_resp["response"]
                .as_str()
                .unwrap_or("Error processing request")
                .to_string()
        }
        Err(err) => {
            eprintln!("Request Error: {:?}", err);
            "Error processing request".to_string()
        }
    }
}
