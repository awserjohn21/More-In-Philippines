
use dotenv::dotenv;
use serde_json::json;
use std::env;
use std::error::Error;

pub async fn legality_basis (facts:&String, )-> Result<String, Box<dyn Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY")
        .map_err(|e| Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e)))?;
    // Create the content to send to OpenAI for further completion
    let request_body = json!({
        "model": "gpt-4",
        "messages": [{
            "role": "system",
            "content":  "Generate the legal arguments and basis for the pleading, including any relevant laws it must be siding the client. You must base it on the law of Phillippines. Make the explanation short and brief."
        }, {
            "role": "user",
            "content": format!(
                "Generate the legal arguments according to the facts given: \n\
            {} ",
            facts,
            
                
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
        let responses: String = format!("FACTS:

The client, Jacquie Salilid, is a resident of Mandaluyong. She has been subject to continuous harassment from the opponent, Stephen Lewis, a resident of Pasig. The harassing events commenced on October 10, 2024. 

On the mentioned date, they both happened to be present at the same bar. The subsequent serious events started when Mr. Lewis initiated an unwanted touch towards Ms. Salilid. Despite her disapprovals to his inappropriate advances, Mr. Lewis continued to escalate his actions, which caused significant distress and discomfort to Ms. Salilid. It had caused her discomfort to such an extent that she has been considering obtaining legal recourse to prevent any future instances. 

Ms. Salilid has sought the professional assistance of Atty. main-dev D. main-dev for handling the legal aspects of the case. The harassment event culminated in causing a damage of a monetary total of 10,000.

Regarding the client's claims, they are largely based on emotional and psychological distress caused by Mr. Lewis' unpalatable and continuous physical boundary violations. Ms. Salilid demands justice and wants to ensure that nobody else falls prey to such intrusive actions by Mr. Lewis. 

Pleading to be generated: Complaint for Damages for Harassment.
");
        // Await the asynchronous function call and handle the result
        match legality_basis(&responses).await {
            Ok(response) => {
                println!("{}", response)
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
} 