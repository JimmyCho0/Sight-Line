from config import settings
from prompts.correction_digest_prompt import CORRECTION_DIGEST_SYSTEM
from services.llm_client import generate_multimodal


class CorrectionDigestAdapter:
    """Turn user correction note + captioned photos into a single LEARNING_SUMMARY line."""

    def __init__(self) -> None:
        pass

    async def summarize(
        self,
        correction_note: str,
        images_with_captions: list[tuple[bytes, str]],
    ) -> str:
        note = (correction_note or "").strip()
        parts: list = []

        intro = (
            "User-written correction context:\n"
            f"{note if note else '(none)'}\n\n"
            "Below are optional user photos; each is labeled with their caption."
        )
        parts.append(intro)

        for i, (raw, cap) in enumerate(images_with_captions):
            parts.append(f"Photo {i + 1} — user caption: {cap or '(no caption)'}")
            parts.append({"mime_type": "image/jpeg", "data": raw})

        if not images_with_captions and not note:
            return ""
        if not images_with_captions:
            parts.append(
                "(No photos — produce the learning summary from the user text alone, 2–4 sentences.)"
            )

        try:
            out = await generate_multimodal(
                stage="correction_digest",
                system_instruction=CORRECTION_DIGEST_SYSTEM,
                parts=parts,
                temperature=0.2,
                max_output_tokens=400,
                response_json=False,
            )
        except Exception:
            return note[:1200] if note else ""

        return out[:2000]
