use crate::models::auto_drafter_object::FormDetails;
use dotenv::dotenv;
use serde_json::json;
use std::env;
use std::error::Error;

pub async  fn facts_generator (form:&FormDetails)-> Result<String, Box<dyn Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY")
        .map_err(|e| Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e)))?;
    // Create the content to send to OpenAI for further completion
    let request_body = json!({
        "model": "gpt-4",
        "messages": [{
            "role": "system",
            "content": "Generate a detailed facts section for the following case residing the client claims. Also include what type of Pleading should it be made of an what are the sections to be focused. Make the explanation short and brief."
        }, {
            "role": "user",
            "content": format!(
                "Generate a detailed facts section for the following case:\n\
                1. Date of :{}\n
                2. Opponent: {}\n
                3. Opponent Details: {}\n
                4. Legal Concern: {}\n
                5. Lawyer: {}\n
                6. Client: {}\n
                7. Client Details: {}\n
                8. Amount involve: {}\n,
                8. Client's Claims : {}\n",

                form.date,
                form.opponent,
                form.opponent_details,
                form.legal_concern,
                form.sender,
                form.client,
                form.client_details,
                form.amount_involve,
                form.concern
            )
        }],
        "max_tokens": 1024
    });

    let client = reqwest::Client::new();
    let response = client
        .post("https://api.openai.com/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&request_body)
        .send()
        .await?;

    let response_json: serde_json::Value = response.json().await?;

    if let Some(choice_content) = response_json
        .get("choices")
        .and_then(|choices| choices.get(0))
        .and_then(|choice| choice.get("message"))
        .and_then(|message| message.get("content"))
        .and_then(|content| content.as_str())
    {
        Ok(choice_content.to_string())
    } else {
        Err("No valid response generated.".into())
    }
}



#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn testing_facts_generator() {
        let responses: FormDetails = FormDetails {
            date: "October 10, 2024".to_string(),
            opponent: "Spehen Lewis".to_string(),
            opponent_details: "Lives in Pasig".to_string(),
            legal_concern: "Custody of childeren".to_string(),
            sender: "Atty. main-dev D. main-dev".to_string(),
            client: "Jacquie Salilid".to_string(),
            client_details: "Mandaluyong".to_string(),
            amount_involve: "0".to_string(),
            concern: "I want to take the custody of my child since he has no means of raising our child. He also physically abusing me.".to_string(),
        };
        // Await the asynchronous function call and handle the result
        match facts_generator(&responses).await {
            Ok(response) => {
                println!("{}", response)
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
}
