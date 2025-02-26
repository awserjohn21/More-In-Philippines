use serde_json::json;

pub async fn form_generator(
    responses: String,
) -> Result<String, Box<dyn Error>> {
    dotenv().ok();
    
    let server_url = "http://192.168.1.21:11434/api/generate"; // Replace with your server's IP
    let html_content = fs::read_to_string("src/agents/letter_agents/letter.html")?;
    
    let request_body = json!({
        "model": "deepseek-r1:32b",
        "prompt": format!(
            "{}",
            request
        ),
        "stream": false,
    });
    
    let client = reqwest::Client::new();
    let response = client.post(server_url).json(&request_body).send().await?;
    
    if response.status().is_success() {
        let response_json: serde_json::Value = response.json().await?;
        if let Some(response_text) = response_json.get("response").and_then(|r| r.as_str()) {
            Ok(response_text.to_string())
        } else {
            Err("No valid response generated.".into())
        }
    } else {
        Err(format!("Request failed with status code: {}", response.status()).into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn testing_content_generate() {
        let request = "how are you?".to_string(); // Updated request

        // Await the asynchronous function call and handle the result
        match form_generator(request).await {
            Ok(response) => {
                println!("{}", response);
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
}
