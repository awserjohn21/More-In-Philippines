from transformers import AutoTokenizer, AutoModelForCausalLM, pipeline
import torch
import sys

def generate_text(prompt):
    model_id = "llama3.2transformer"  # Replace with your specific model ID

    # Load the tokenizer
    tokenizer = AutoTokenizer.from_pretrained(model_id)

    # Load the model
    model = AutoModelForCausalLM.from_pretrained(
        model_id,
        return_dict=True,
        low_cpu_mem_usage=True,
        torch_dtype=torch.float16,
        device_map="auto",
        trust_remote_code=True,
    )

    # Set pad_token_id if it's not set
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token_id = tokenizer.eos_token_id
    if model.config.pad_token_id is None:
        model.config.pad_token_id = model.config.eos_token_id

    # Set up the pipeline
    pipe = pipeline(
        "text-generation",
        model=model,
        tokenizer=tokenizer,
        torch_dtype=torch.float16,
        device_map="auto",
    )

    # Prepare the input for the model
    messages = [{"role": "user", "content": prompt}]
    formatted_prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)

    # Generate text
    outputs = pipe(
        formatted_prompt,
        max_new_tokens=2048,
        do_sample=True,
    )
    return outputs[0]["generated_text"]

if __name__ == "__main__":
    prompt = sys.argv[1] if len(sys.argv) > 1 else "Who is Vincent van Gogh?"
    result = generate_text(prompt)
    print(result)
