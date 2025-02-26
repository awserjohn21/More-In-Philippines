use warp::ws::{Message, WebSocket};
use warp::Filter;
use std::sync::Arc;
use tokio::sync::Mutex;
use futures_util::{StreamExt, SinkExt};
use serde::{Deserialize, Serialize};
use serde_json::json;
use dotenv::dotenv;
use reqwest;

#[derive(Serialize, Deserialize, Debug)]
struct ChatMessage {
    id: u64,
    text: String,
    sender: String,
}

pub struct Conversation {
    history: Vec<String>,
}

impl Conversation {
    pub fn new() -> Self {
        Self { history: vec![] }
    }

    pub async fn generate_response(&mut self, request: String) -> Result<String, Box<dyn std::error::Error>> {
        dotenv().ok();
        let server_url = "http://192.168.1.21:11434/api/generate";

        self.history.push(format!("User: {}", request));
        let prompt = self.history.join("\n");

        let request_body = json!({
            "model": "deepseek-r1:32b",
            "prompt": prompt,
            "stream": false,
        });

        let client = reqwest::Client::new();
        let response = client.post(server_url).json(&request_body).send().await?;

        if response.status().is_success() {
            let response_json: serde_json::Value = response.json().await?;
            if let Some(response_text) = response_json.get("response").and_then(|r| r.as_str()) {
                let ai_response = format!("AI: {}", response_text);
                self.history.push(ai_response.clone());
                Ok(response_text.to_string())
            } else {
                Err("No valid response generated.".into())
            }
        } else {
            Err(format!("Request failed with status code: {}", response.status()).into())
        }
    }
}

async fn handle_connection(ws: WebSocket, conversation: Arc<Mutex<Conversation>>) {
    let (mut tx, mut rx) = ws.split();

    while let Some(result) = rx.next().await {
        if let Ok(msg) = result {
            if let Ok(text) = msg.to_str() {
                if let Ok(chat_msg) = serde_json::from_str::<ChatMessage>(text) {
                    let mut conv = conversation.lock().await;
                    let ai_response = conv.generate_response(chat_msg.text).await.unwrap_or("AI Error".to_string());

                    let response_msg = ChatMessage {
                        id: chat_msg.id + 1,
                        text: ai_response,
                        sender: "AI".to_string(),
                    };

                    let response_json = serde_json::to_string(&response_msg).unwrap();
                    if let Err(e) = tx.send(Message::text(response_json)).await {
                        eprintln!("Error sending message: {:?}", e);
                    }
                }
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let conversation = Arc::new(Mutex::new(Conversation::new()));

    let chat_route = warp::path("chat")
        .and(warp::ws())
        .map(move |ws: warp::ws::Ws| {
            let conversation = conversation.clone();
            ws.on_upgrade(move |socket| handle_connection(socket, conversation))
        });

    let routes = chat_route.with(warp::cors().allow_any_origin());

    warp::serve(routes).run(([127, 0, 0, 1], 6969)).await;
}
