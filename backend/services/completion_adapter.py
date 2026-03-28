import base64
import json
from typing import Optional

from models.response import CompletionResponse
from prompts.completion_prompt import COMPLETION_SYSTEM_PROMPT
from config import settings
from services.llm_client import generate_multimodal


class CompletionAdapter:
    def __init__(self):
        pass

    async def check(
        self,
        image_b64: str,
        task_context: str,
        reference_b64: Optional[str] = None,
    ) -> CompletionResponse:
        try:
            cur_bytes = base64.b64decode(image_b64)
        except Exception:
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error="Failed to decode base64 image.",
            )

        ref_bytes: Optional[bytes] = None
        if reference_b64:
            try:
                rb = base64.b64decode(reference_b64)
                if len(rb) >= 100:
                    ref_bytes = rb
            except Exception:
                ref_bytes = None

        parts: list = []
        if ref_bytes is not None:
            parts.append("IMAGE 1 — REFERENCE (snapshot from when guidance started):")
            parts.append({"mime_type": "image/jpeg", "data": ref_bytes})
            parts.append("IMAGE 2 — CURRENT VIEW:")
        else:
            parts.append("CURRENT VIEW:")
        parts.append({"mime_type": "image/jpeg", "data": cur_bytes})
        tail = f"task_context:\n{task_context}"
        if ref_bytes is not None:
            tail += (
                "\n\nCompare IMAGE 1 (reference) to IMAGE 2 (current). "
                "Decide if the user's task appears complete based on visible change and the context."
            )
        parts.append(tail)

        try:
            raw = await generate_multimodal(
                stage="completion",
                system_instruction=COMPLETION_SYSTEM_PROMPT,
                parts=parts,
                temperature=0.15,
                max_output_tokens=400,
                response_json=True,
            )
        except TimeoutError:
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error="Vision model timed out.",
            )
        except Exception as e:
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error=f"Vision model error: {str(e)}",
            )

        if raw is None or not str(raw).strip():
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error="Empty model response. Try again.",
            )

        try:
            clean_raw = str(raw).strip()
            if clean_raw.startswith("```"):
                lines = clean_raw.split("\n")
                if len(lines) > 2:
                    clean_raw = "\n".join(lines[1:-1]).strip()
            parsed = json.loads(clean_raw)
        except json.JSONDecodeError:
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error="Failed to parse model JSON output.",
            )

        tc = bool(parsed.get("task_complete", False))
        msg = str(parsed.get("completion_message", "") or "").strip()
        if not msg:
            msg = "Task complete." if tc else "Keep going — the task is not done yet."
        try:
            conf = float(parsed.get("confidence", 0.5))
            conf = max(0.0, min(1.0, conf))
        except (TypeError, ValueError):
            conf = 0.5

        return CompletionResponse(task_complete=tc, completion_message=msg, confidence=conf, error=None)
