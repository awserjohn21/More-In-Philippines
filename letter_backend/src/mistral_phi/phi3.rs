use anyhow::{anyhow, Result};
use mistralrs::{
    IsqType, PagedAttentionMetaBuilder, TextMessageRole, TextMessages, TextModelBuilder,
};

pub async fn generate_text(prompt: &str) -> Result<String> {
    // Build the model
    let model: mistralrs::Model = TextModelBuilder::new("microsoft/Phi-3-mini-128k-instruct")
        .with_isq(IsqType::Q4K)
        .with_paged_attn(|| PagedAttentionMetaBuilder::default().build())?
        .build()
        .await
        .map_err(|e| anyhow!("Failed to build the model: {:?}", e))?;

    // Prepare the messages
    let messages = TextMessages::new()
        .add_message(TextMessageRole::System, "Your task is to answer questions properly.")
        .add_message(TextMessageRole::User, prompt);

    // Send request and handle potential errors
    let response = model
        .send_chat_request(messages)
        .await
        .map_err(|e| anyhow!("Failed to send chat request: {:?}", e))?;

    // Extract content safely, with clearer error handling
    response
        .choices
        .first()
        .and_then(|choice| choice.message.content.as_ref())
        .cloned()
        .ok_or_else(|| anyhow!("No content in response"))
}

#[tokio::test]
async fn test_prompt() {
    let prompt = "Who is van Gogh";

    match generate_text(prompt).await {
        Ok(description) => {
            println!("Prompt Response: {}", description);
            assert!(!description.is_empty(), "Description should not be empty");
        }
        Err(e) => {
            eprintln!("Error during prompt analysis: {}", e);
            panic!("Test failed due to error");
        }
    }
}
