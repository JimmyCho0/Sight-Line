"""
Placeholder for migrating learning to a DigitalOcean Agent + managed data store.

Set LEARNING_BACKEND=digitalocean in .env and implement this class to call your DO workflow.
"""

from typing import Any


class DigitalOceanLearningBackendStub:
    async def record_memory(self, **fields: Any) -> str:
        # Replace with DO Agent persistence; return a stable id when implemented.
        return "digitalocean-pending"

    async def build_context_for_question(self, question: str, limit: int = 3) -> str:
        return ""

    async def build_learning_bundle_for_question(self, question: str) -> tuple[str, list[bytes]]:
        return "", []

    async def count_memories(self) -> int:
        return 0

    async def list_memories(self, limit: int = 200) -> list:
        return []

    async def delete_memory(self, memory_id: str) -> bool:
        return False

    async def patch_memory(
        self,
        memory_id: str,
        overlay_hint: str | None = None,
        audio_response: str | None = None,
        correction_note: str | None = None,
        correction_entries: list[dict] | None = None,
        correction_images_b64: list[str] | None = None,
    ) -> bool:
        return False

    async def get_memory_row(self, memory_id: str) -> dict | None:
        return None

    async def set_correction_digest(self, memory_id: str, text: str | None) -> bool:
        return False
