use std::env;
use serde_json::{json, to_string};
use tokio::io::{self, AsyncBufReadExt};
use dotenv::dotenv;


#[tokio::main]
pub async fn values_generator() -> Result<(), Box<dyn std::error::Error>> {
    // Load environment variables from .env
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY").expect("Missing OPENAI_API_KEY");

    let questions: Vec<&str> = vec![
   
    ];
    let answers: Vec<&str> = vec![
    ];
  // Combine questions and answers into the conversation history
    let conversation_history = questions.iter()
    .zip(answers.iter())
    .map(|(q, a)| format!("Q: {}\nA: {}", q, a))
    .collect::<Vec<String>>()
    .join("\\n");

    // Create the content to send to OpenAI for further completion
    let mut request_body = json!({
    "model": "gpt-4o-mini",
    "messages": [{
        "role": "system",
        "content": "Your task is to generate values for the different parts of a formal letter based on the conversation's history of questions and answers. The response should be in array format, with the following parts in this exact order:
        
        1. **Date of the Letter** (formatted as 'Month D, YYYY', e.g., January 05, 2002). If the date is missing, insert '[Date of letter]' as a placeholder.
        2. **Recipient Name** (formatted as 'First Name Middle Initial, Last Name', e.g., Juan Joseph D. Cruz if Middle Initial and Lastname is not clear write the fullname base on the conversation). If the recipient's name is missing, insert '[Recipient name]'.
        3. **Recipient Details**, write each line all the personal details such as job position, recipient address or depends on the details given. 
            **Note:** If any of the recipient details are missing, leave the corresponding insert '[Recipient details]'.
        4. **Subject of the Letter** (e.g., Demand Letter, Formal Demand Letter, Notice of Breach of Contract, Cease and Desist Order, Notice of Intent to Sue). If the subject is missing, insert '[Type of letter]'.
        5. **Sender's Full Name** (formatted as 'First Name, Middle Initial, Last Name'). If the sender's name is missing put Atty. main-dev D. main-dev.
        6. **Conforme** (If the letter requires a signature of conformity, include the full name of the person who needs to sign; if not, insert 'Conforme not needed').
        7. **Main Content** (All relevant details needed in the body of the letter and explain it briefly).

        Ensure that the array contains exactly these seven elements. For missing details, provide short descriptions inside brackets as placeholders (e.g., '[Date of letter]', '[Recipient name]'). For recipient details, if all lines are missing, return '[Recipient details]'; otherwise, leave specific lines blank if they are missing."
    }, {
        "role": "user",
        "content": format!("Conversation history so far:\n{}", conversation_history)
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

// #[cfg(test)]
// mod tests{
//     use super::*;
//     #[test]
//     fn testing_values_generate(){
//         values_generator();
//     }

// } 