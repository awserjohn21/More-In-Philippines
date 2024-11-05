use std::process::Command;

fn call_python_script(prompt: &str) -> Result<String, String> {
    let venv_python = ".venv/bin/python3"; // Ensure this path is correct
    let output = Command::new(venv_python)
        .arg("llama_prompt.py") // Python script path
        .arg(prompt)             // Prompt argument
        .output()                // Execute the command
        .map_err(|e| e.to_string())?; // Handle errors

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        Ok(result.to_string())
    } else {
        let error = String::from_utf8_lossy(&output.stderr);
        Err(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_llama() {
        let prompt = "This is a test, give a short response";

        match call_python_script(prompt) {
            Ok(result) => {
                println!("Response from Python script: {}", result);
            },
            Err(e) => {
                println!("Error calling Python script: {}", e);
            },
        }
    }   
}
