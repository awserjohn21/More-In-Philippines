use std::env;
use std::io::{self, Write};
use serde_json::json;
use dotenv::dotenv;
#[tokio::main]
pub async fn chat_generator() -> Result<(), Box<dyn std::error::Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY").expect("Missing OPENAI_API_KEY");
    
    // Initial question
    println!("\x1B[32mAI's response:\n\x1B[0m");
    let initial_question = "Hi there! Let's work on creating a letter. Could you provide me about the details on this letter?".to_string();
    let mut questions: Vec<String> = vec![initial_question];
    let mut answers: Vec<String> = Vec::new();
    println!("\x1B[92m{}\x1B[0m",questions[0]);

    loop {
        // Read user input
        print!("\x1B[94mYour response: \n\n\x1B[0m");
        io::stdout().flush()?;
        let mut user_response = String::new();
        io::stdin().read_line(&mut user_response)?;
        let user_response = user_response.trim();

        if user_response.eq_ignore_ascii_case("exit") {
            break;
        }

        // Push the user's response to answers
        answers.push(user_response.to_string());
        
        // Generate conversation history
        let conversation_history = questions.iter()
            .zip(answers.iter())
            .map(|(q, a)| format!("Q: {}\nA: {}", q, a))
            .collect::<Vec<String>>()
            .join("\\n");

        // Prepare the request body for the AI
        let follow_up_prompt = "\\nIs there anything else you'd like to add?";

        // Update request body to include full history and let OpenAI analyze what’s missing
        let mut request_body = json!( {
            "model": "gpt-4o-mini",
            "messages": [{
                "role": "system",
                "content": "You are an assistant designed to help users gather information for writing a letter. Based on the user's entire conversation history, analyze the details and ask about any missing information.You also need to ask basic information about the name of recipient , details of the recipient , who will be sending the letter, does the letter need to be confirmed by someone if yes ask the name of the person who needs to confirm also the most important to provide the type of the letter and its content. Ensure consistency and do not ask for previously provided details. The response should only be asking 1-3 questions at a time. Prioritize your response in questioning about the main content of the letter. Make sure that your responses will be like conversation just provide 2-5 sentence to you response. If the user gives unrelated statements explain what is your purpose."
            }, {
                "role": "user",
                "content": format!("Conversation history so far:\n{}{}", conversation_history, follow_up_prompt)
            }],
            "max_tokens": 1024
        });

        // Make the API request
        let client = reqwest::Client::new();
        let response = client
            .post("https://api.openai.com/v1/chat/completions")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&request_body)
            .send()
            .await?;

        // Handle the response
        let response_json: serde_json::Value = response.json().await?;
        if let Some(choice_content) = response_json.get("choices")
            .and_then(|choices| choices.get(0))
            .and_then(|choice| choice.get("message"))
            .and_then(|message| message.get("content"))
            .and_then(|content| content.as_str()) 
        {
            println!("\x1B[32mAI's response:\x1B[0m\n\n\x1B[92m{}\x1B[0m", choice_content);
            // Push AI's response to questions
            questions.push(choice_content.to_string());
        } else {
            println!("No content generated from the AI.");
        }
    }
    Ok(())
}




#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn testing_chat_loop(){
        chat_generator();
    }
}