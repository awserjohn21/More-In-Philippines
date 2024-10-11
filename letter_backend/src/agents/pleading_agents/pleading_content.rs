use dotenv::dotenv;
use serde_json::json;
use std::collections::HashMap;
use std::env;
use std::error::Error;
use std::fs;
use std::hash::Hash;

pub async fn pleading_content_generator (facts:&String, legal_basis:&String)-> Result<HashMap<String,String>, Box<dyn Error>> {
    dotenv().ok();
    let api_key = env::var("OPENAI_API_KEY")
        .map_err(|e| Box::<dyn Error>::from(format!("Missing OPENAI_API_KEY: {}", e)))?;
    let html_content = fs::read_to_string("src/agents/pleading_agents/sample.html")?;
    let content= format!("Your task is to create a Pleading. Base on the facts, legal basis provided. Format it in html and make sure it is in this same format:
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
        let mut response:HashMap<String, String>=HashMap::new();
        response.insert("res".to_string(),choice_content.to_string());
        Ok(response)
    } else {
        Err("No valid response generated.".into())
    }
}




#[cfg(test)]
mod tests {

    use super::*;
    #[tokio::test]
    async fn testing_pleading_content_generator() {
        let legal_basis:String = format!("LEGAL ARGUMENTS AND BASIS FOR THE PLEADING:

Under Article 213 of the Family Code of the Philippines, in case of separation of the parents, parental authority and custody of a child below seven years old should be given to the mother, unless there's court judgment based on compelling reasons depriving the mother of such authority. 

1. Ms. Salilid can present evidence proving Mr. Lewis's financial instability, as it is crucial in ensuring that the custodial parent can provide for the child's basic needs. This is under Section 14 of the Child and Youth Welfare Code, which states that \"Every child has the right to a balanced diet, adequate clothing, sufficient shelter, proper medical attention, and all the basic physical requirements of a healthy and vigorous life.\"

2. She can also provide proof of Mr. Lewis's physical abuse toward her. Under Section 5 of the Anti-Violence against Women and their Children Act of 2004 (RA 9262), if proven, Mr. Lewis could be perpetrating psychological violence against the child by causing mental or emotional anguish to Ms. Salilid, which detrimentally affects the child's psychological and emotional development.

3. Lastly, Ms. Salilid can demonstrate her ability to provide a stable, safe, and nurturing environment, in line with the child's best interests. The best interest of the child principle is enshrined in Section 3(c) of RA 9262, and Section 8 of the Child and Youth Welfare Code, which stipulates that \"In all questions regarding the care, custody, education and property of the child, his welfare shall be the paramount consideration.\"

In conclusion, the mother has the legal standing to initiate a case for full custody under the Family Code of the Philippines, specifically Article 213, the Child and Youth Welfare Code, Section 14, RA 9262, and existing jurisprudence. The allegations of financial instability and physical abuse can serve as compelling reasons in the court's decision, considering the principle of the child's best interests.");
        let facts:String = format!("FACTS:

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
");

        // Await the asynchronous function call and handle the result
        match pleading_content_generator(&facts, &legal_basis).await {
            Ok(response) => {
                println!("{:?}", response)
            }
            Err(e) => {
                panic!("Test failed with error: {:?}", e); // Handle potential error
            }
        }
    }
}


