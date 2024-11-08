use anyhow::Result;
use std::fs;
use std::path::Path;
use image::DynamicImage;
use mistralrs::{IsqType, TextMessageRole, VisionLoaderType, VisionMessages, VisionModelBuilder};

pub async fn analyze_image(path: &Path) -> Result<String> {
    let model = VisionModelBuilder::new("microsoft/Phi-3.5-vision-instruct", VisionLoaderType::Phi3V)
        .with_isq(IsqType::Q4K)
        .build()
        .await?;

    let bytes = fs::read(path)?;
    let image = image::load_from_memory(&bytes)?;

    let messages = VisionMessages::new()
        .add_message(TextMessageRole::System, "Your task is to analyze the picture. Depict what possible crime is happening.")
        .add_phiv_image_message(
            TextMessageRole::User,
            "What is depicted here? Please describe the scene in detail.",
            image,
        );

    let response = model.send_chat_request(messages).await?;
    Ok(response.choices[0].message.content.as_ref().unwrap().clone())
}

// Test function for analyzing the image
#[tokio::test]
async fn test_analyze_image() {
    let image_path: &Path = Path::new("crime_samples/died.jpeg");

    match analyze_image(image_path).await {
        Ok(description) => {
            println!("Analysis Result: {}", description);
            assert!(!description.is_empty(), "Description should not be empty");
        }
        Err(e) => {
            eprintln!("Error during image analysis: {}", e);
            panic!("Test failed due to error");
        }
    }
}
