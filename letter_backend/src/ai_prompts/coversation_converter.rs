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
    "Hi there! Let's work on creating a letter. Could you provide me about the details on this letter?", "Great! We're working on a letter about Mr. Gilmark Estabas. What type of letter are you looking to create? For example, is it a formal letter, a recommendation, or something else? Additionally, can you give me a bit more detail about the content you want to include?","Got it! You're writing a letter to Mr. Gilmark Estabas regarding his need to move out because the place has been bought. Who will be sending this letter? Additionally, does the letter need to be confirmed by someone, and if so, what is the name of that person?","Thanks for that information! Who will be the sender of the letter? This will help me format it correctly. Also, do you have the specific address or any additional details about Mr. Gilmark Estabas that you'd like to include in the letter?","
Thanks for providing the sender's name! To finalize the letter, could you please confirm if you have any specific address for Mr. Gilmark Estabas that you want to include? Additionally, do you want to mention any specific deadline by which he should move out?","Great, I have most of the details! Just to wrap this up, would you like to include any specific deadline by which Mr. Gilmark Estabas should move out? Also, do you want to add any particular reason for the move, or just state that the place has been bought?"
    ];
    let answers: Vec<&str> = vec!["Make me a Letter about Mr. Gilmark Estabas","It is a letter for him to move out to the place he is currently residing because the place has already been bought","not needed","Atty main-dev D. main-dev","To his place at LOT 3-C-1-I-7 Victorino Compound, Brgy. Bambang, [redacted].","It has been bought by HGT Corp"
    ];
  // Combine questions and answers into the conversation history
    let conversation_history = questions.iter()
    .zip(answers.iter())
    .map(|(q, a)| format!("Q: {}\nA: {}", q, a))
    .collect::<Vec<String>>()
    .join("\\n");

    // Create the content to send to OpenAI for further completion
    let request_body = json!({
    "model": "gpt-4o-mini",
    "messages": [{
        "role": "system",
        "content": "Your task is to generate values for the different parts of a formal letter based on the conversation's history of questions and answers. The response should be in array format, with the following parts in this exact order:

        1. **Date of the Letter** (formatted as 'Month D, YYYY', e.g., January 05, 2002). If the date is missing, insert '[Date of letter]' as a placeholder. If it states that today is the date just still put [Date of letter].
        2. **Recipient Name** (formatted as 'First Name Middle Initial, Last Name', e.g., Juan Joseph D. Cruz if Middle Initial and Lastname is not clear write the fullname base on the conversation). If the recipient's name is missing, insert '[Recipient name]'.
        3. **Recipient Details**, write each line all the personal details such as job position, recipient address or depends on the details given. 
            **Note:** If any of the recipient details are missing, leave the corresponding insert '[Recipient details]'. You must segregate each line the details. 
        4. **Subject of the Letter** (e.g., Demand Letter, Formal Demand Letter, Notice of Breach of Contract, Cease and Desist Order, Notice of Intent to Sue). If the subject is missing, insert '[Type of letter]'.
        5. **Sender's Full Name** (formatted as 'First Name, Middle Initial, Last Name'). If the sender's name is missing put Atty. main-dev D. main-dev.
        6. **Conforme** (If the letter requires a signature of conformity, include the full name of the person who needs to sign; if not, insert 'Conforme not needed').
        7. **Main Content** (All relevant details needed in the body of the letter and explain it briefly).

        Ensure that the array contains exactly these seven elements. For missing details, provide short descriptions inside brackets as placeholders (e.g., '[Date of letter]', '[Recipient name]'). For recipient details, if all lines are missing, return '[Recipient details]'; otherwise, leave specific lines blank if they are missing. You must not include the backticks such as '```json ```' when you return a value. Use '\\n' if you need to add a new line"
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
            // println!("{}",choice_content);
            // Print the generated letter without repeating the response content 
            let vector: Vec<String> = serde_json::from_str(choice_content)?;
            // Print the resulting vector
            for item in vector.iter() {
                println!("{:?}", item);
    }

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
    fn testing_values_generate(){
        values_generator();
    }

} 