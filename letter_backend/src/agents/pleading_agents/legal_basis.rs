
use dotenv::dotenv;
use serde_json::json;
use std::collections::HashMap;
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

On October 10, 2024, Ms. Jacquie Salilid of Mandaluyong, represented by Atty. main-dev D. main-dev, initiated a case against Mr. Stephen Lewis of Pasig. The case concerns the custody of their child, for which no monetary amount is involved. 

Ms. Salilid claims that Mr. Lewis is financially unstable and incapable of properly raising their child. She further alleges that she has been a victim of Mr. Lewis's physical abuse, as part of which she fears for the welfare and safety of the child. 

Ms. Salilid is hence seeking full custody of the child, maintaining that it will serve the child's best interests, providing them with a stable, safe, and nurturing environment. With these allegations, it's clear that Ms. Salilid is prioritizing her child's welfare and believes that she can offer a better upbringing.

TYPE OF PLEADING AND SECTIONS TO BE FOCUSED:

This should be made as a Complaint for Child Custody and Protection Order, which would fall under Family Law. The Complaint should primarily focus on the following sections:

1. Jurisdiction and Venue: Outlining why the court has jurisdiction over the matter and why the venue is appropriate.

2. Parties Involved: Detailed explanation about the plaintiff (Ms. Jacquie Salilid) and defendant (Mr. Stephen Lewis), their relationship to each other and, most importantly, to the child.

3. Facts of the Case: This should underscore the allegations of financial instability and physical abuse against Mr. Lewis, and Ms. Salilid's capability as the mother to take care of the child.

4. Prayer for Relief: This section should specifically request that full custody is granted to Ms. Salilid, and where necessary, a protection order against Mr. Lewis.

The most crucial areas of focus here would undoubtedly be the Facts of the Case and the Prayer for Relief. The facts need to clearly demonstrate the reasons for Ms. Salilid's concern over the welfare of the child, and should therefore substantiate her allegations against Mr. Lewis. The Prayer for Relief, on the other hand, must unequivocally state her desired outcome from the lawsuit.
.");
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