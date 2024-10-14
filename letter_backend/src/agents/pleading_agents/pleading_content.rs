use dotenv::dotenv;
use serde_json::json;
use std::env;
use std::error::Error;
use std::fs;

pub async fn pleading_content_generator (facts:&String, legal_basis:&String)-> Result<String, Box<dyn Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY")
        .map_err(|e| Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e)))?;
    let html_content = fs::read_to_string("src/agents/pleading_agents/pleading.html")?;
    let content= format!("Your task is to create a Pleading. Generate the section of the pleading that can support the client. Base all the details based on the facts amd legal basis provided. You must expound the details given. Format it in html and copy the allignment in this template:
    {}
",html_content);
    // Create the content to send to OpenAI for further completion
    let request_body = json!({
        "model": "gpt-4",
        "messages": [{
            "role": "system",
            "content": format!("{}
",content )
        }, {
            "role": "user",
            "content": format!("Here are details presented in the case:\n
            Facts:{}\n
            Legal Basis: {}\n

            ",facts, 
            legal_basis,

            )
        }],
        "max_tokens": 2048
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
    async fn testing_pleading_content_generator() {
        let legal_basis:String = format!("ARGUMENTS:

1. The actions of Mr. Lewis can be considered as 'Harassment' under Republic Act No. 11313, also known as the \"Safe Spaces Act\" of the Philippines. This law holds individuals accountable for gender-based sexual harassment in streets, public spaces, online, workplaces, and educational institutions. According to this, Mr. Lewis' unwanted touching and escalating inappropriate advances towards Ms. Salilid clearly violated Section 3(a) and 3(c) of the Act.

2. Another relevant law is Republic Act No. 9262, or the “Anti-Violence Against Women and Their Children Act of 2004,” as amended. This law aims to protect women and their children from violence and harassment. Under Section 3A of the Act, the sustained behaviour of Mr. Lewis has undoubtedly caused emotional distress and psychological anguish to Ms. Salilid.

3. As per Article 26 of the Civil Code of the Philippines, every person should respect the dignity, personality, privacy, and peace of mind of his neighbors and other persons. The act of Mr. Lewis can be seen as a clear violation of Ms. Salilid's right to privacy and peace of mind.

4. In line with the Civil Damages claimed by Ms. Salilid, Article 2217 of the Civil Code of the Philippines provides that moral damages include physical suffering, mental anguish, fright, serious anxiety, besmirched reputation, wounded feelings, moral shock, social humiliation, and similar injury. Considering this, Ms. Salilid is entitled to claim for moral damages for the suffering caused by Mr. Lewis.

In conclusion, we plea for damages due to harassment, specifically moral damages for psychological and emotional distress that Mr. Lewis has inflicted upon Ms. Salilid, violating her rights under Civil Code and Republic Acts of the Philippines. We believe Ms. Salilid deserves justice that is due to her, under the laws and regulations prevalent in our society.");
        let facts:String = format!("FACTS:

The client, Jacquie Salilid, is a resident of Mandaluyong. She has been subject to continuous harassment from the opponent, Stephen Lewis, a resident of Pasig. The harassing events commenced on October 10, 2024. 

On the mentioned date, they both happened to be present at the same bar. The subsequent serious events started when Mr. Lewis initiated an unwanted touch towards Ms. Salilid. Despite her disapprovals to his inappropriate advances, Mr. Lewis continued to escalate his actions, which caused significant distress and discomfort to Ms. Salilid. It had caused her discomfort to such an extent that she has been considering obtaining legal recourse to prevent any future instances. 

Ms. Salilid has sought the professional assistance of Atty. main-dev D. main-dev for handling the legal aspects of the case. The harassment event culminated in causing a damage of a monetary total of 10,000.

Regarding the client's claims, they are largely based on emotional and psychological distress caused by Mr. Lewis' unpalatable and continuous physical boundary violations. Ms. Salilid demands justice and wants to ensure that nobody else falls prey to such intrusive actions by Mr. Lewis. 

Pleading to be generated: Complaint for Damages for Harassment.

");

        // Await the asynchronous function call and handle the result
        match pleading_content_generator(&facts, &legal_basis).await {
            Ok(response) => {
                println!("{}", response)
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
}


