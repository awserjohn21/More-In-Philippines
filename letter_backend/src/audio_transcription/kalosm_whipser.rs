use kalosm::sound::{ AsyncSourceTranscribeExt, MicInput, TextStream, Whisper, WhisperSource };


// Temporary
// Slower when using CPU
// Needs GPU to run faster
pub async fn audio_transciption() {
    let model = Whisper::builder()
        .with_source(WhisperSource::SmallEn)
        .build()
        .await.unwrap();

    let mic = MicInput::default();
    let stream = mic.stream().unwrap();

    let mut text_stream = stream.transcribe(model);

    text_stream.to_std_out().await.unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::test;
    
    #[test]
    async fn test_audio_transcription() {
        let model = Whisper::builder()
            .with_source(WhisperSource::BaseEn)
            .build()
            .await
            .expect("Failed to build Whisper model");

        let mic = MicInput::default();
        let stream = mic.stream().expect("Failed to start mic stream");

        println!("Start speaking:");

        let mut text_stream = stream.transcribe(model);

        let result = text_stream.to_std_out().await;

        // Assert that transcription was successful
        assert!(result.is_ok(), "Transcription failed with error: {:?}", result.err());
    }
}