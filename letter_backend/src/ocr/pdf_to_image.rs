use std::path::{Path, PathBuf};
use std::process::Command;
use std::fs;

fn convert_pdf_to_images(pdf_path: &Path, output_dir: &str) -> Result<(), String> {
    // Check if the PDF file exists
    if !pdf_path.exists() {
        return Err(format!("PDF file not found: {}", pdf_path.display()));
    }

    // Check if the output directory exists, and create it if it doesn't
    let output_path = PathBuf::from(output_dir);
    if !output_path.exists() {
        fs::create_dir_all(&output_path)
            .map_err(|err| format!("Failed to create output directory '{}': {}", output_dir, err))?;
    }

    // Construct the output file prefix (e.g., 'output_images/output')
    let output_prefix = output_path.join("output");
    let output_str = output_prefix.to_str().ok_or_else(|| format!("Failed to convert output path to string"))?;

    // Execute the `pdftoppm` command
    let output = Command::new("pdftoppm")
        .arg(pdf_path)                // Input PDF file
        .arg("-png")                  // Output format as PNG images
        .arg(output_str)              // Output prefix
        .output()
        .map_err(|err| format!("Failed to execute pdftoppm command: {}", err))?;

    // Handle the command's output and check for errors
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Error during PDF to image conversion: {}", stderr));
    }

    println!("PDF converted to images successfully!");

    Ok(())
}

#[cfg(test)]
mod tests{

    use super::*;
    #[test]
    fn test_converter(){
        let path = Path::new("src/ocr/20240115-COMPLAINT.pdf");
        let value = "src/ocr";

        convert_pdf_to_images(path, value);
    }
}