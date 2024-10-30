// Alternative to kalosm-sound
// The recorded audio is understandable
// `transcribe` method of `AudioClip` struct resample first the recording then transcribe the audio recording

use std::sync::mpsc::channel;
use color_eyre::eyre::{eyre, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use whisper_rs::{FullParams, WhisperContext, WhisperContextParameters};
use std::sync::{Arc, Mutex};
use dasp::{interpolate::linear::Linear, signal, Signal};

#[derive(Clone)]
pub struct AudioClip {
    samples: Vec<f32>,
    sample_rate: u32
}

impl AudioClip {
    /// Records audio from the default input device and returns an `AudioClip` instance
    pub fn record() -> Result<AudioClip> {
        // Access the default audio input device
        let host = cpal::default_host();
        let device = host.default_input_device().ok_or_else(|| eyre!("No input device"))?;
        println!("Input device: {}", device.name()?);
        let config = device.default_input_config()?;

        // Create an AudioClip with empty samples and the input device's sample rate
        let clip = AudioClip {
            samples: Vec::new(),
            sample_rate: config.sample_rate().0
        };

        // Use Arc and Mutex to safely share clip data across threads
        let clip = Arc::new(Mutex::new(Some(clip)));
        let clip_2 = clip.clone();

        println!("Begin recording...");
        let err_fn = move |err| {
            eprintln!("An error occured on stream {}", err);
        };

        let channels = config.channels();

        // Writes input audio data into the clip buffer
        type ClipHandle = Arc<Mutex<Option<AudioClip>>>;
        fn write_input_data<T>(input: &[T], channels: u16, writer: &ClipHandle)
        where
            T: cpal::Sample,
        {
            if let Ok(mut guard) = writer.try_lock() {
                if let Some(clip) = guard.as_mut() {
                    for frame in input.chunks(channels.into()) {
                        clip.samples.push(frame[0].to_f32());
                    }
                }
            }
        }

        // Build input stream based on sample format
        let stream = match config.sample_format() {
            cpal::SampleFormat::F32 => device.build_input_stream(
                &config.into(),
                move |data, _: &_| write_input_data::<f32>(data, channels, &clip_2),
                err_fn,
            )?,
            cpal::SampleFormat::I16 => device.build_input_stream(
                &config.into(),
                move |data, _: &_| write_input_data::<i16>(data, channels, &clip_2),
                err_fn,
            )?,
            cpal::SampleFormat::U16 => device.build_input_stream(
                &config.into(),
                move |data, _: &_| write_input_data::<u16>(data, channels, &clip_2),
                err_fn,
            )?,
        };

        // Start the audio stream for recording
        stream.play()?;

        // Wait for a Ctrl-C signal to stop recording
        let (tx, rx) = channel();
        ctrlc::set_handler(move || tx.send(()).expect("Could not send signal on channel."))?;
        println!("Waiting for Ctrl-C...");
        rx.recv()?;
        println!("Got it! Exiting...");

        drop(stream); // Stop the audio stream
        let clip = clip.lock().unwrap().take().unwrap(); // Retrieve recorded audio

        eprintln!("Recorded {} samples", clip.samples.len());
        Ok(clip)
    }

    /// Resamples the audio to a specific smaple rate
    pub fn resample (&self, sample_rate: u32) -> AudioClip {
        // Return the original clip if already at the target sample rate
        if self.sample_rate == sample_rate {
            return self.clone();
        }

        // Use linear interpolation to change the sample rate
        let mut signal = signal::from_iter(self.samples.iter().copied());
        let a = signal.next();
        let b = signal.next();

        let linear = Linear::new(a, b);

        AudioClip {
            samples: signal
                .from_hz_to_hz(linear, self.sample_rate as f64, sample_rate as f64)
                .take(self.samples.len() * (sample_rate as usize) / (self.sample_rate as usize))
                .collect(),
            sample_rate
        }
    }

    /// Transcribes the recorded audio using WHisper and prints out the transcription
    pub fn transcribe(&self) {
        // Resample audio to 16 kHz as required by the Whisper
        let resampled_clip = self.resample(16000);

        // Load the Whisper model (Update the `model_path` as needed)
        let mdoel_path = "src/audio_transcription/model/ggml-small.en.bin";
        let ctx = WhisperContext::new_with_params(
            mdoel_path, 
            WhisperContextParameters::default()
        ).expect("Failed to load model");

        // Set transcription parameters (e.g., using a greedy sampling strategy)
        let params = FullParams::new(whisper_rs::SamplingStrategy::Greedy { best_of: 1 });

        // Run the transcription
        let mut state = ctx.create_state().expect("Failed to create state");
        state
            .full(params, &resampled_clip.samples[..])
            .expect("Failed to run model");

        // Retrieve and print each segment of transcribed text with timestamps
        let num_segments = state
            .full_n_segments()
            .expect("Failed to get number of segments");
        
        for i in 0..num_segments {
            let segment = state
                .full_get_segment_text(i)
                .expect("Faled to get segment");
            let start_timestamp = state
                .full_get_segment_t0(i)
                .expect("Failed to get segment start timestamp");
            let end_timestamp = state
                .full_get_segment_t1(i)
                .expect("Failed to get segment end timestamp");

            println!("[{} - {}]: {}", start_timestamp, end_timestamp, segment);
        }
    }

}


#[cfg(test)]
mod tests {
    use super::*;
    
    #[test]
    fn test_transcribe() -> Result<()> {
        let record = match AudioClip::record() {
            Ok(audio_clip) => audio_clip,
            Err(e) => {
                eprintln!("Failed to record audio: {:?}", e);
                AudioClip {
                    sample_rate: 0,
                    samples: Vec::new()
                }
            }
        };

        // Check that recording produced samples
        assert!(
            !record.samples.is_empty(),
            "Recoring failed: No audio samples capture."
        );

        record.transcribe();

        Ok(())

    }
}