"""
Multimodal LLM calls: Google Gemini (default) or DigitalOcean Gradient agent HTTP API.

DO agent docs: POST {base}/api/v1/chat/completions?agent=true with Bearer access key.
"""

from __future__ import annotations

import asyncio
import base64
from typing import Any, Literal

import google.generativeai as genai
import httpx

from config import llm_backend_for, settings


def _gemini_configure() -> None:
    if not (settings.GEMINI_API_KEY or "").strip():
        raise RuntimeError("GEMINI_API_KEY is required for LLM stages using gemini")
    genai.configure(api_key=settings.GEMINI_API_KEY.strip())


def _parts_to_openai_messages(system_instruction: str, parts: list[Any]) -> list[dict[str, Any]]:
    """Gemini-style parts (str + {mime_type, data}) → OpenAI-style messages with multimodal user content."""
    out: list[dict[str, Any]] = []
    if system_instruction and str(system_instruction).strip():
        out.append({"role": "system", "content": str(system_instruction).strip()})
    content: list[dict[str, Any]] = []
    for p in parts:
        if isinstance(p, str):
            if p.strip():
                content.append({"type": "text", "text": p})
        elif isinstance(p, dict) and p.get("mime_type") and p.get("data") is not None:
            raw = p["data"]
            if isinstance(raw, memoryview):
                raw = raw.tobytes()
            b64 = base64.b64encode(raw).decode("ascii")
            mime = str(p["mime_type"])
            content.append(
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
            )
    if not content:
        content.append({"type": "text", "text": "(no content)"})
    out.append({"role": "user", "content": content})
    return out


async def _do_agent_post(body: dict[str, Any]) -> str:
    base = (settings.DO_AGENT_BASE_URL or "").strip().rstrip("/")
    key = (settings.DO_AGENT_API_KEY or "").strip()
    if not base or not key:
        raise RuntimeError(
            "DO_AGENT_BASE_URL and DO_AGENT_API_KEY are required for LLM stages using do_agent",
        )
    url = f"{base}/api/v1/chat/completions?agent=true"
    timeout = float(settings.VISION_TIMEOUT_SECONDS) + 20.0
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(
            url,
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json=body,
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"DO agent HTTP {resp.status_code}: {resp.text[:800]}")
    data = resp.json()
    try:
        return (data["choices"][0]["message"]["content"] or "").strip()
    except (KeyError, IndexError, TypeError) as e:
        raise RuntimeError(f"Unexpected DO agent response shape: {data!r}") from e


async def _generate_do_agent(
    system_instruction: str,
    parts: list[Any],
    temperature: float,
    max_output_tokens: int,
    response_json: bool,
) -> str:
    messages = _parts_to_openai_messages(system_instruction, parts)
    body: dict[str, Any] = {
        "model": (settings.DO_AGENT_MODEL or "ignored").strip(),
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_output_tokens,
        "stream": False,
    }
    if response_json:
        body["response_format"] = {"type": "json_object"}
        try:
            return await _do_agent_post(body)
        except RuntimeError as e:
            err = str(e)
            if "400" not in err and "422" not in err:
                raise
            body.pop("response_format", None)
            return await _do_agent_post(body)
    return await _do_agent_post(body)


async def _generate_gemini(
    system_instruction: str,
    parts: list[Any],
    temperature: float,
    max_output_tokens: int,
    response_json: bool,
) -> str:
    _gemini_configure()
    gen_kwargs: dict[str, Any] = {
        "temperature": temperature,
        "max_output_tokens": max_output_tokens,
    }
    if response_json:
        gen_kwargs["response_mime_type"] = "application/json"
    gen_cfg = genai.GenerationConfig(**gen_kwargs)

    model = genai.GenerativeModel(
        model_name=settings.VISION_MODEL,
        system_instruction=system_instruction or None,
        generation_config=gen_cfg,
    )

    def _call() -> str:
        r = model.generate_content(parts)
        return (r.text or "").strip()

    return await asyncio.wait_for(
        asyncio.to_thread(_call),
        timeout=float(settings.VISION_TIMEOUT_SECONDS),
    )


async def generate_multimodal(
    *,
    stage: Literal["scan", "completion", "memory_curator", "correction_digest"],
    system_instruction: str,
    parts: list[Any],
    temperature: float,
    max_output_tokens: int,
    response_json: bool,
) -> str:
    """
    Send system prompt + Gemini-style parts (text strings and JPEG dicts).
    Backend is chosen from settings per `stage` (see LLM_BACKEND_* in config).
    """
    backend = llm_backend_for(stage)
    if backend == "do_agent":
        return await _generate_do_agent(
            system_instruction,
            parts,
            temperature,
            max_output_tokens,
            response_json,
        )
    return await _generate_gemini(
        system_instruction,
        parts,
        temperature,
        max_output_tokens,
        response_json,
    )
