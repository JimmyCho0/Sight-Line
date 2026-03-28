import base64
import json
from dataclasses import dataclass
from typing import Optional

from config import settings
from prompts.memory_curator_prompt import MEMORY_CURATOR_SYSTEM
from services.llm_client import generate_multimodal


@dataclass
class CuratorResult:
    should_store: bool
    reason: str
    reflection: str
    overlay_hint: Optional[str] = None
    audio_response: Optional[str] = None


class MemoryCuratorAdapter:
    def __init__(self) -> None:
        pass

    async def evaluate(
        self,
        *,
        question: str,
        object_type: str,
        target_part: str,
        intent: str,
        overlay_hint: str,
        audio_response: str,
        image_before_b64: Optional[str] = None,
        image_after_b64: Optional[str] = None,
        progress_snapshots_b64: Optional[list[str]] = None,
    ) -> CuratorResult:
        """Multimodal pass: reflect on guidance vs visuals before committing to the library."""
        parts: list = []

        text = (
            f"User question: {question}\n"
            f"Object type: {object_type}\n"
            f"Target part: {target_part}\n"
            f"Intent: {intent}\n"
            f"Planned overlay hint: {overlay_hint}\n"
            f"Planned spoken guidance: {audio_response}\n"
        )
        parts.append(text)

        def add_jpeg(label: str, b64: str) -> None:
            try:
                raw = base64.b64decode(b64)
            except Exception:
                return
            if len(raw) < 500:
                return
            parts.append(f"[{label}]")
            parts.append({"mime_type": "image/jpeg", "data": raw})

        if image_before_b64:
            add_jpeg("BASELINE (start of task)", image_before_b64)
        if image_after_b64:
            add_jpeg("COMPLETED (when task was marked done)", image_after_b64)

        snaps = progress_snapshots_b64 or []
        cap = max(0, settings.MEMORY_CURATOR_MAX_SNAPSHOTS)
        for i, s in enumerate(snaps[:cap]):
            add_jpeg(f"PROGRESS t={i + 1}", s)

        if len(parts) <= 1:
            # No images — still judge on text; model may be conservative
            parts.append("(No images provided; judge from text only.)")

        try:
            raw = await generate_multimodal(
                stage="memory_curator",
                system_instruction=MEMORY_CURATOR_SYSTEM,
                parts=parts,
                temperature=0.2,
                max_output_tokens=500,
                response_json=True,
            )
        except Exception:
            return CuratorResult(
                should_store=True,
                reason="Curator timed out; storing by default.",
                reflection="",
            )

        try:
            clean = raw.strip()
            if clean.startswith("```"):
                lines = clean.split("\n")
                if len(lines) > 2:
                    clean = "\n".join(lines[1:-1]).strip()
            data = json.loads(clean)
            return CuratorResult(
                should_store=bool(data.get("should_store", True)),
                reason=str(data.get("reason", ""))[:500],
                reflection=str(data.get("reflection", ""))[:500],
                overlay_hint=(data.get("overlay_hint") or None),
                audio_response=(data.get("audio_response") or None),
            )
        except json.JSONDecodeError:
            return CuratorResult(
                should_store=True,
                reason="Curator parse failed; storing by default.",
                reflection="",
            )
