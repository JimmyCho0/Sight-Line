from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    GEMINI_API_KEY: str = ""
    VISION_MODEL: str = "gemini-3.1-flash-lite-preview"
    # DigitalOcean Gradient agent — create "Endpoint Access Keys" in DO UI
    DO_AGENT_BASE_URL: str = ""
    DO_AGENT_API_KEY: str = ""
    DO_AGENT_MODEL: str = "ignored"
    # Per-stage LLM: gemini | do_agent (use DO for slow paths, Gemini for interactive scan/completion)
    LLM_BACKEND_SCAN: str = "gemini"
    LLM_BACKEND_COMPLETION: str = "gemini"
    LLM_BACKEND_MEMORY_CURATOR: str = "do_agent"
    LLM_BACKEND_CORRECTION_DIGEST: str = "do_agent"
    # If set, overrides all stages (same as legacy VISION_BACKEND)
    LLM_BACKEND_ALL: str = ""
    # Deprecated: use LLM_BACKEND_* or LLM_BACKEND_ALL; if set, behaves like LLM_BACKEND_ALL
    VISION_BACKEND: str = ""
    UNKEY_API_ID: str
    # When true, localhost still verifies keys (demo / staging); default skips Unkey on loopback.
    UNKEY_ENFORCE_LOCAL: bool = False
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    CORS_ORIGINS: str = "http://localhost:3000"
    VISION_TIMEOUT_SECONDS: int = 10
    # Learning agent (local SQLite; set LEARNING_BACKEND=digitalocean for DO migration stub)
    LEARNING_ENABLED: bool = True
    LEARNING_SAVE_IMAGES: bool = True
    LEARNING_BACKEND: str = "sqlite"
    # How many stored JPEG parts (baseline + completion across memories) to attach per Scan.
    LEARNING_REFERENCE_IMAGES_MAX: int = 4
    # Second-stage "memory curator" model pass before SQLite write.
    MEMORY_CURATOR_ENABLED: bool = True
    # Max progress snapshots sent to the curator (not stored count; storage has its own cap).
    MEMORY_CURATOR_MAX_SNAPSHOTS: int = 4
    # After user saves captioned correction photos, compress to text (no raw images on every Scan).
    CORRECTION_DIGEST_ENABLED: bool = True

    class Config:
        env_file = ".env"


@lru_cache()
def get_settings() -> Settings:
    return Settings()


settings = get_settings()


def llm_backend_for(
    stage: Literal["scan", "completion", "memory_curator", "correction_digest"],
) -> str:
    """Resolve gemini vs do_agent for a pipeline stage."""
    s = settings
    for key in ("LLM_BACKEND_ALL", "VISION_BACKEND"):
        override = (getattr(s, key, "") or "").strip().lower()
        if override in ("gemini", "do_agent"):
            return override
    per = {
        "scan": s.LLM_BACKEND_SCAN,
        "completion": s.LLM_BACKEND_COMPLETION,
        "memory_curator": s.LLM_BACKEND_MEMORY_CURATOR,
        "correction_digest": s.LLM_BACKEND_CORRECTION_DIGEST,
    }.get(stage, "gemini")
    v = (per or "gemini").strip().lower()
    return v if v in ("gemini", "do_agent") else "gemini"
