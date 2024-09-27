use std::env;
use serde_json::{json, to_string};
use tokio::io::{self, AsyncBufReadExt};
use dotenv::dotenv;


#[tokio::main]
async fn chat_generate()-> Result<(), Box<dyn std::error::Error>> {

    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY").expect("Missing OPENAI_API_KEY");
    let questions: Vec<String> = vec![
    "Hi there! Let's work on creating a letter Could you provide me about the details on this letter".to_string(),"Great, a demand letter it is! To help you craft it effectively, could you share the main content or specific demands you want to include in the letter? Also, who is the recipient of this letter and what details should I know about them?".to_string()
];

    let answers: Vec<String> = vec![
    "I want to make a demand letter about Stephen Lewis".to_string()
    ];
    //Combine questions and answers into the conversation history
    let conversation_history = questions.iter()
        .zip(answers.iter())
        .map(|(q, a)| format!("Q: {}\nA: {}", q, a))
        .collect::<Vec<String>>()
        .join("\\n");

    // Friendly follow-up prompt
    let follow_up_prompt = "\\nIs there anything else you'd like to add?";

    // Update request body to include full history and let OpenAI analyze what’s missing
    let mut request_body = json!( {
        "model": "gpt-4o-mini",
        "messages": [{
            "role": "system",
            "content": "You are an assistant designed to help users gather information for writing a letter. Based on the user's entire conversation history, analyze the details and ask about any missing information.You also need to ask basic information about the name of recipient , details of the recipient , who will be sending the letter, does the letter need to be confirmed by someone and the most important to provide the type of the letter and its content. Ensure consistency and do not ask for previously provided details. The response should only be asking 1-3 questions at a time. Prioritize your response in questioning about the main content of the letter. Make sure that your responses will be like conversation just provide 2-5 sentence to you response"
        }, {
            "role": "user",
            "content": format!("Conversation history so far:\n{}{}", conversation_history, follow_up_prompt)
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
            println!("\nGenerated Response:\n{}", choice_content);

        } else {
            // Handle the case where no content was generated
            println!("No Response.");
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
    fn testing_chat_manual(){
        chat_generate();
    }
}