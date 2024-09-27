
use std::env;
use serde_json::json;
use tokio::io::{self, AsyncBufReadExt};
use dotenv::dotenv;

#[tokio::main]
pub async fn content_generate() -> Result<(), Box<dyn std::error::Error>> {
    // Load environment variables from .env
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY").expect("Missing OPENAI_API_KEY");


    let responses = vec![ "[Date of letter]",
    "[Date of letter]",
    "Gilmark E., Estebas",
    "[Recipient details]",
    "Demand Letter",
    "Atty. main-dev D. main-dev",
    "Conforme not needed",
    "This is a formal demand letter requesting payment of 10 billion (10B) for legal fees owed by the recipient."  ];


   

    // Create the content to send to OpenAI for further completion
    let mut request_body = json!({
        "model": "gpt-4o-mini",
        "messages": [{
            "role": "system",
            "content": "You are a proffesional lawyer in the Philippines specialized in drafting professional letters in accordance with Philippine law. Based on the provided details, generate the letter content strictly in JSON format with the following keys only: 'date', 'recipient_name', 'recipient_details', 'subject_of_letter', 'content_of_letter', 'sender', and 'conforme'. The guidelines for each key are as follows: \
                \n1. **date**: Format as 'Month Day, Year'. If the content given is '[Date of letter]' do not change details\
                \n2. **recipient_name**: Include the recipient's full name. \
                \n3. **recipient_details**: Provide the recipient’s address or additional information. Format each detail on a new line. **Do not** include the recipient’s name in this field. \
                \n4. **subject_of_letter**: The expected values here are like (e.g: Demand Letter). \
                \n5. **content_of_letter**: Structure the content professionally expound the content given. Support the letter by adding contents with a clear introduction, body, and conclusion. Also you must not assume any details such as gender and age unless it is implied. Add two new lines after each paragraph to improve readability. End the content with the line: 'Please be guided accordingly.' Ensure logical flow and clarity throughout. \
                \n6. **sender**: The format that will be needed is the sender's full name \
                \n7. **conforme**: If applicable, include the name and agreement phrase in the format 'Juan dela Cruz'. If not required, leave the value empty but **retain the key**."
        }, {
            "role": "user",
            "content": format!(
                "Create a letter using the following details:\n\
                Date: {}\n\
                Recipient Name: {}\n\
                Recipient Details: {}\n\
                Subject: {}\n\
                Sender: {}\n\
                Conforme: {}\n\
                Main Content: {}",
                responses[0],  // Date
                responses[1],  // Recipient Name
                responses[2],  // Recipient Details
                responses[3],  // Subject
                responses[4],  // Sender
                responses[5],  // Conforme (e.g., "Yes by Gilmark Estabas")
                responses[6]   // Main Content (summary or prompt for OpenAI to expand)
            )
        }],
        "max_tokens": 1024
    });


    
        
    // Make the OpenAI API request using reqwest
    let client = reqwest::Client::new();
    let response = client
        .post("https://api.openai.com/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&request_body)
        .send()
        .await?;

    // Handle the response from OpenAI
    let response_json: serde_json::Value = response.json().await?;

    if let Some(choices) = response_json.get("choices") {
        if let Some(choice_content) = choices.get(0)
            .and_then(|v| v.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str()) 
        {
            // Print the generated letter without repeating the response content 
            println!("\nGenerated Letter:\n{}", choice_content);
        } else {
            // Handle the case where no content was generated
            println!("No letter content generated from the completion.");
        }
    } else {
        // Handle the case where the response is unexpected
        println!("Unexpected response from OpenAI.");
    }

    Ok(())

}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn testing_content_generate(){
        content_generate();
    }

     
} 