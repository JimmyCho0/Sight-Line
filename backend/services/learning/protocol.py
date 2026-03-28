"""Learning backends: local SQLite now; swap for DigitalOcean Agent / managed DB later."""

from typing import Protocol, runtime_checkable


@runtime_checkable
class LearningBackend(Protocol):
    async def record_memory(self, **fields) -> str: ...

    async def build_context_for_question(self, question: str, limit: int = 3) -> str: ...

    async def count_memories(self) -> int: ...
