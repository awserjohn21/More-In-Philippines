use crate::models::auto_drafter_object::FormDetails;
use dotenv::dotenv;
use serde_json::json;
use std::collections::HashMap;
use std::env;
use std::error::Error;
pub async fn form_generator(
    responses: &FormDetails,
) -> Result<HashMap<String, String>, Box<dyn Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY")
        .map_err(|e| Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e)))?;
    // Create the content to send to OpenAI for further completion
    let request_body = json!({
        "model": "gpt-4o-mini",
        "messages": [{
            "role": "system",
            "content": "Your task is to generate formal letter. Every letter you ar going to make is based on the senders point of view. The response should be in JSON format, with the expected KEY values should be in this order:
                1. **date**
                2. **opponent**
                3. **opponent_details**
                4. **legal_concern**
                5. **sender**
                6. **client** 
                7. **client_details** 
                8. **amount_involve** 
                9. **concern**
            The return The guidelines for each values are as follows: 
                1. **date**: Format as 'Month Day, Year'. If the content given is '[Date of letter] remain its value as [Date of letter]
                2. **opponent**:(formatted as 'First Name Middle Initial, Last Name', e.g., Juan Joseph D. Cruz if Middle Initial and Lastname is not clear write the fullname base on the conversation). If the opponent's name is missing, insert '[Recipient name]'.
                3. **opponent_details**: Provide the recipient’s address or additional information. Rephrase the context professionally that its intended for letter opponent's details. Format each line base on professional letter format like its a reipient details do not add annotations of the line details. **Do not** include the opponent's name in this field. Use '<br />' if you need to add a new line Never use '\\n' if you will add a new line.
                4. **legal_concern**:  (e.g., Demand Letter, Formal Demand Letter, Notice of Breach of Contract, Cease and Desist Order, Notice of Intent to Sue). Rephrase it professionally if it does not sound formal. If the subject is missing, insert '[Legal Concern]'.
                5. **sender**: formatted as 'First Name Middle Initial, Last Name', e.g., Juan Joseph D. Cruz if Middle Initial and Lastname is not clear write the fullname base on the conversation). If the sender's name is missing, insert '[Sender name]'.
                6. **client**: If applicable, include the name and agreement paraphrase the context into the format'Juan D. Cruz'.If its empty it means there is no client involve leave the value empty but **remain its order**.
                7. **client_details**: Provide the client's address or additional information. Rephrase the context professionally that its intended for letter opponent's details. Format each line base on professional letter format like its a reipient details do not add annotations of the line details. **Do not** include the client's name in this field. Use '<br />' if you need to add a new line Never use '\\n' if you will add a new line. If its empty it means there is no client involve leave the value empty but **remain its order**.
                8. **amount_involve**: Format it in Peso like '₱1,234.56'. If it is 0 or empty it means that there is no amount involve in the letter. 
                9.. **concern**: Structure the content professionally expound the content given. Support the letter by adding contents with a clear introduction, body, and conclusion. Alwyas start the letter like:(Example one: 'Dear Mr. Cruz', Example two: 'Dear Ms. Estabas',Example three: 'Dear Dr. Cruz') Make the content atleast 200 words or above. Also you must not assume any details such as gender and age unless it is implied. Add two new lines after each paragraph to improve readability. End the content with a line: 'Please be guided accordingly.' Ensure logical flow and clarity throughout. Do not include any closing such 'Sincerly, Juan dela Cruz'.Use '<br />' if you need to add a new line. Never use '\\n' if you will add a new line.
                You must not include the backticks such as '```json ```' when you return a value."
        }, {
            "role": "user",
            "content": format!(
                "Create a letter using the following details:\n\
                1. date:{}\n
                2. opponent: {}\n
                3. opponent_details: {}\n
                4. legal_concern: {}\n
                5. sender: {}\n
                6. client: {}\n
                7. client_details: {}\n
                8. amount_involve: {}\n,
                8. concern: {}\n",

                responses.date,
                responses.opponent,
                responses.opponent_details,
                responses.legal_concern,
                responses.sender,
                responses.client,
                responses.client_details,
                responses.amount_involve,
                responses.concern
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
        serde_json::from_str::<HashMap<String, String>>(choice_content)
            .map_err(|e| Box::new(e) as Box<dyn Error>)
    } else {
        Err("No valid response generated.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn testing_content_generate() {
        let responses: FormDetails = FormDetails {
            date: "October 10, 2024".to_string(),
            opponent: "Spehen Lewis".to_string(),
            opponent_details: "Lives in Pasig".to_string(),
            legal_concern: "Payment Needed".to_string(),
            sender: "Atty. main-dev D. main-dev".to_string(),
            client: "".to_string(),
            client_details: "".to_string(),
            amount_involve: "100,00".to_string(),
            concern: "he  needs to pay to his bill".to_string(),
        };
        // Await the asynchronous function call and handle the result
        match form_generator(&responses).await {
            Ok(response) => {
                println!("{:?}", response)
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
}
