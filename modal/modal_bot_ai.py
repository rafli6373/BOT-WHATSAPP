"""
Modal.com Serverless GPU Backend for Paymira-MD (.hfimg & .hfai)
- Auto-start on request, auto-shutdown after 30-45s idle (scale-to-zero)
- Image: SG161222/RealVisXL_V5.0_Lightning (SDXL, no safety checker, optional SDXL LoRA)
- Chat/Deep Research: cognitivecomputations/Dolphin3.0-Llama3.1-8B (Uncensored LLM)

Deploy once from your PC:
    pip install modal
    modal setup
    modal deploy modal/modal_bot_ai.py

Then copy the 2 printed *.modal.run URLs into your bot's .env:
    MODAL_IMG_URL=https://<user>--paymira-uncensored-ai-sdxlgenerator-generate.modal.run
    MODAL_AI_URL=https://<user>--paymira-uncensored-ai-uncensoredllm-chat.modal.run
"""

import io
import os
import modal

app = modal.App("paymira-uncensored-ai")

# Persistent Volume so HuggingFace weights are cached across cold starts
model_volume = modal.Volume.from_name("paymira-ai-models", create_if_missing=True)
CACHE_DIR = "/models/hf"

sdxl_image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "torch==2.5.1",
        "diffusers>=0.31.0",
        "transformers>=4.46.0",
        "accelerate>=1.0.0",
        "safetensors>=0.4.5",
        "peft>=0.13.0",
        "pillow>=10.4.0",
        "fastapi[standard]>=0.115.0",
    )
    .env({"HF_HOME": CACHE_DIR})
)

llm_image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "torch==2.5.1",
        "transformers>=4.46.0",
        "accelerate>=1.0.0",
        "bitsandbytes>=0.44.1",
        "safetensors>=0.4.5",
        "sentencepiece>=0.2.0",
        "fastapi[standard]>=0.115.0",
    )
    .env({"HF_HOME": CACHE_DIR})
)

SDXL_MODEL_ID = os.environ.get("SDXL_MODEL_ID", "SG161222/RealVisXL_V5.0_Lightning")
LLM_MODEL_ID = os.environ.get("LLM_MODEL_ID", "cognitivecomputations/Dolphin3.0-Llama3.1-8B")


def _check_auth(body: dict):
    expected = (os.environ.get("MODAL_API_KEY") or "").strip()
    if not expected:
        return True
    provided = str(body.get("api_key") or "").strip()
    return provided == expected


@app.cls(
    gpu="T4",
    image=sdxl_image,
    volumes={"/models": model_volume},
    scaledown_window=30,
    max_containers=1,
    timeout=300,
)
class SDXLGenerator:
    @modal.enter()
    def load_model(self):
        import torch
        from diffusers import AutoPipelineForText2Image, EulerDiscreteScheduler

        self.pipe = AutoPipelineForText2Image.from_pretrained(
            SDXL_MODEL_ID,
            torch_dtype=torch.float16,
            variant="fp16",
            use_safetensors=True,
            safety_checker=None,
            requires_safety_checker=False,
        )
        self.pipe.scheduler = EulerDiscreteScheduler.from_config(
            self.pipe.scheduler.config,
            timestep_spacing="trailing",
        )
        self.pipe.enable_vae_slicing()
        self.pipe.to("cuda")
        self.active_lora = None
        model_volume.commit()

    @modal.fastapi_endpoint(method="POST")
    def generate(self, body: dict):
        from fastapi import Response
        import torch

        if not _check_auth(body):
            return Response(content='{"error":"Unauthorized"}', status_code=401, media_type="application/json")

        prompt = str(body.get("prompt") or "").strip()
        if not prompt:
            return Response(content='{"error":"Prompt kosong"}', status_code=400, media_type="application/json")

        negative_prompt = str(
            body.get("negative_prompt")
            or "ugly, deformed, bad anatomy, bad hands, blurry, low quality, watermark, text"
        )
        width = max(512, min(1344, int(body.get("width") or 1024)))
        height = max(512, min(1344, int(body.get("height") or 1024)))
        width = (width // 8) * 8
        height = (height // 8) * 8
        steps = max(4, min(30, int(body.get("steps") or 6)))
        guidance = float(body.get("guidance_scale") or 2.0)
        lora_repo = str(body.get("lora") or "").strip() or None

        if lora_repo != self.active_lora:
            if self.active_lora:
                try:
                    self.pipe.unload_lora_weights()
                except Exception:
                    pass
                self.active_lora = None
            if lora_repo:
                self.pipe.load_lora_weights(lora_repo)
                self.active_lora = lora_repo

        with torch.inference_mode():
            img = self.pipe(
                prompt=prompt,
                negative_prompt=negative_prompt,
                width=width,
                height=height,
                num_inference_steps=steps,
                guidance_scale=guidance,
            ).images[0]

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=92)
        return Response(content=buf.getvalue(), media_type="image/jpeg")


@app.cls(
    gpu="T4",
    image=llm_image,
    volumes={"/models": model_volume},
    scaledown_window=45,
    max_containers=1,
    timeout=300,
)
class UncensoredLLM:
    @modal.enter()
    def load_model(self):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

        bnb_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.float16,
            bnb_4bit_use_double_quant=True,
        )
        self.tokenizer = AutoTokenizer.from_pretrained(LLM_MODEL_ID)
        self.model = AutoModelForCausalLM.from_pretrained(
            LLM_MODEL_ID,
            quantization_config=bnb_config,
            device_map="auto",
        )
        self.model.eval()
        model_volume.commit()

    @modal.fastapi_endpoint(method="POST")
    def chat(self, body: dict):
        from fastapi.responses import JSONResponse
        import torch

        if not _check_auth(body):
            return JSONResponse({"error": {"message": "Unauthorized"}}, status_code=401)

        messages = body.get("messages") or []
        if not messages:
            return JSONResponse({"error": {"message": "messages kosong"}}, status_code=400)

        max_tokens = max(64, min(2048, int(body.get("max_tokens") or 1024)))
        temperature = float(body.get("temperature") if body.get("temperature") is not None else 0.7)

        prompt_text = self.tokenizer.apply_chat_template(
            messages,
            tokenize=False,
            add_generation_prompt=True,
        )
        inputs = self.tokenizer([prompt_text], return_tensors="pt").to(self.model.device)

        with torch.inference_mode():
            out_ids = self.model.generate(
                **inputs,
                max_new_tokens=max_tokens,
                do_sample=temperature > 0,
                temperature=max(0.05, temperature),
                top_p=0.9,
                pad_token_id=self.tokenizer.eos_token_id,
            )

        gen_ids = out_ids[0][inputs.input_ids.shape[1] :]
        answer = self.tokenizer.decode(gen_ids, skip_special_tokens=True).strip()

        return JSONResponse(
            {
                "model": LLM_MODEL_ID,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": answer}}],
            }
        )
