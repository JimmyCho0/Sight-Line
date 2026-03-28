from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from config import settings
from services.correction_digest_adapter import CorrectionDigestAdapter
from services.memory_curator_adapter import MemoryCuratorAdapter
from services.learning.sqlite_backend import SqliteLearningBackend, _parse_correction_entries


def get_learning_backend():
    b = (settings.LEARNING_BACKEND or "sqlite").lower().strip()
    if b == "digitalocean":
        from services.learning.digitalocean_stub import DigitalOceanLearningBackendStub

        return DigitalOceanLearningBackendStub()
    return SqliteLearningBackend()


@dataclass
class RecordOutcome:
    id: str
    stored: bool
    curator_note: Optional[str] = None


class LearningAgentService:
    """
    Facade used by the orchestrator and /api/learn routes.
    Optional memory curator runs before persisting to SQLite.
    """

    def __init__(self) -> None:
        self._backend = get_learning_backend()

    async def build_context_for_question(self, question: str) -> str:
        return await self._backend.build_context_for_question(question, limit=3)

    async def build_learning_bundle_for_question(self, question: str) -> tuple[str, list[bytes]]:
        fn = getattr(self._backend, "build_learning_bundle_for_question", None)
        if fn is not None:
            return await fn(question)
        ctx = await self.build_context_for_question(question)
        return ctx, []

    async def record(self, **fields) -> RecordOutcome:
        fields = dict(fields)
        ps = fields.get("progress_snapshots")
        if ps is None:
            fields["progress_snapshots"] = []
        elif not isinstance(ps, list):
            fields["progress_snapshots"] = []

        if settings.MEMORY_CURATOR_ENABLED:
            cur = MemoryCuratorAdapter()
            r = await cur.evaluate(
                question=str(fields.get("question", "")),
                object_type=str(fields.get("object_type", "")),
                target_part=str(fields.get("target_part", "")),
                intent=str(fields.get("intent", "")),
                overlay_hint=str(fields.get("overlay_hint", "")),
                audio_response=str(fields.get("audio_response", "")),
                image_before_b64=fields.get("image"),
                image_after_b64=fields.get("image_completion"),
                progress_snapshots_b64=fields.get("progress_snapshots") or [],
            )
            if not r.should_store:
                return RecordOutcome(
                    id="",
                    stored=False,
                    curator_note=(r.reason or r.reflection or "").strip() or None,
                )
            if r.overlay_hint:
                fields["overlay_hint"] = str(r.overlay_hint)[:200]
            if r.audio_response:
                fields["audio_response"] = str(r.audio_response)[:2000]
            ref = (r.reflection or r.reason or "").strip()
            fields["curator_reflection"] = ref[:2000] if ref else None
        else:
            fields.pop("curator_reflection", None)

        mid = await self._backend.record_memory(**fields)
        note = fields.get("curator_reflection")
        if isinstance(note, str) and note.strip():
            cn = note.strip()
        else:
            cn = None
        return RecordOutcome(id=mid, stored=True, curator_note=cn)

    async def count(self) -> int:
        return await self._backend.count_memories()

    async def list_memories(self, limit: int = 200) -> list:
        fn = getattr(self._backend, "list_memories", None)
        if fn is None:
            return []
        return await fn(limit)

    async def delete_memory(self, memory_id: str) -> bool:
        fn = getattr(self._backend, "delete_memory", None)
        if fn is None:
            return False
        return await fn(memory_id)

    async def patch_memory(
        self,
        memory_id: str,
        overlay_hint: str | None = None,
        audio_response: str | None = None,
        correction_note: str | None = None,
        correction_entries: list[dict[str, Any]] | None = None,
        correction_images: list[str] | None = None,
    ) -> bool:
        fn = getattr(self._backend, "patch_memory", None)
        if fn is None:
            return False
        ok = await fn(
            memory_id,
            overlay_hint=overlay_hint,
            audio_response=audio_response,
            correction_note=correction_note,
            correction_entries=correction_entries,
            correction_images_b64=correction_images,
        )
        if ok and settings.CORRECTION_DIGEST_ENABLED:
            need = (
                correction_note is not None
                or correction_entries is not None
                or correction_images is not None
            )
            if need:
                await self._refresh_correction_digest(memory_id)
        return ok

    async def _refresh_correction_digest(self, memory_id: str) -> None:
        fn_row = getattr(self._backend, "get_memory_row", None)
        fn_set = getattr(self._backend, "set_correction_digest", None)
        if fn_row is None or fn_set is None:
            return
        row = await fn_row(memory_id)
        if not row:
            return
        note = str(row.get("correction_note") or "").strip()
        raw = row.get("correction_image_paths")
        entries = _parse_correction_entries(str(raw) if raw else None)
        root = Path(__file__).resolve().parent.parent
        pairs: list[tuple[bytes, str]] = []
        for e in entries:
            rel = e.get("path")
            if not rel:
                continue
            p = root / rel
            if not p.is_file():
                continue
            try:
                pairs.append((p.read_bytes(), e.get("caption") or ""))
            except OSError:
                continue
        if not note and not pairs:
            await fn_set(memory_id, None)
            return
        dig = CorrectionDigestAdapter()
        summary = await dig.summarize(note, pairs)
        await fn_set(memory_id, summary or None)


@lru_cache
def get_learning_agent() -> LearningAgentService:
    return LearningAgentService()
