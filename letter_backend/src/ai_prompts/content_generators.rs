
use std::env;
use serde_json::json;
use std::collections::HashMap;
use dotenv::dotenv;
use std::error::Error;

pub async fn form_generator(responses: Vec<String>) -> Result<HashMap<String, String>, Box<dyn Error>>{
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY").map_err(|e| {
        Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e))
    })?;
    // Create the content to send to OpenAI for further completion
    let request_body = json!({
        "model": "gpt-4o-mini",
        "messages": [{
            "role": "system",
            "content": "You are a proffesional lawyer in the Philippines specialized in drafting professional letters in accordance with Philippine law. The response should be in JSON format, with the expected KEY values should be in this order: 
                1. **date_of_letter** 
                2. **receiver_name**
                3. **receiver_details**
                4. **subject_of_letter**
                5. **sender**
                6. **conforme** 
                7. **content**
            The return The guidelines for each values are as follows: 
                1. **date of letter**: Format as 'Month Day, Year'. If the content given is '[Date of letter] remain its value as [Date of letter]
                2. **receiver_name**:(formatted as 'First Name Middle Initial, Last Name', e.g., Juan Joseph D. Cruz if Middle Initial and Lastname is not clear write the fullname base on the conversation). If the recipient's name is missing, insert '[Recipient name]'.
                3. **recipient details**: Provide the recipient’s address or additional information. Rephrase the context professionally that its intended for letter recipient details. Format each line base on professional letter format. **Do not** include the recipient’s name in this field. If the value is [Recipient details] remain its value as [Recipient details].Use '<br />' if you need to add a new line Never use '\\n' if you will add a new line.
                4. **subject of letter**:  (e.g., Demand Letter, Formal Demand Letter, Notice of Breach of Contract, Cease and Desist Order, Notice of Intent to Sue). Rephrase it professionally if it does not sound formal. If the subject is missing, insert '[Type of letter]' If the value given is [Type of letter] do not change the value. 
                5. **sender**: (formatted as 'First Name, Middle Initial, Last Name'). If the sender's name is missing put Atty. main-dev D. main-dev.
                6. **conforme**: If applicable, include the name and agreement paraphrase the context into the format'Juan D. Cruz'.If not required, leave the value empty but **remain its order**.
                7. **content of letter**: Structure the content professionally expound the content given. Support the letter by adding contents with a clear introduction, body, and conclusion. Alwyas start the letter like:(Example one: 'Dear Mr. Cruz', Example two: 'Dear Ms. Estabas',Example three: 'Dear Dr. Cruz') Make the content atleast 200 words or above. Also you must not assume any details such as gender and age unless it is implied. Add two new lines after each paragraph to improve readability. End the content with a line: 'Please be guided accordingly.' Ensure logical flow and clarity throughout. Do not include any closing such 'Sincerly, Juan dela Cruz'.Use '<br />' if you need to add a new line. Never use '\\n' if you will add a new line.
                You must not include the backticks such as '```json ```' when you return a value."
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
mod tests{
    use super::*;
    #[tokio::test]
    async fn testing_content_generate(){
        let responses:Vec<String>=vec!["September 30, 2024".to_string(),"Louis Aneglo Del Rosario".to_string(),"Taytay Rizal".to_string(),"Demand Letter".to_string(),"Atty. main-dev D. main-dev".to_string(),"Yes ny, Gilmark Estabas".to_string(),"he is harrasing hes workmates and physically abusing them".to_string()];
        // Await the asynchronous function call and handle the result
        match form_generator(responses).await {
            Ok(response) => {
                println!("{:?}",response)
        }
            Err(e) => {
                panic!("Test failed with error: {:?}", e);  // Handle potential error
            }
        }
    }
}

     