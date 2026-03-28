from typing import Optional

from pydantic import BaseModel, Field, field_validator


class ScanRequest(BaseModel):
    image: str = Field(..., description="Base64-encoded JPEG image")
    question: str = Field(..., min_length=1, max_length=500, description="User's question about the object")


class LearnMemoryRequest(BaseModel):
    """Save a successful scan snapshot so future scans can retrieve similar guidance."""

    question: str = Field(..., min_length=1, max_length=2000)
    object_type: str = Field(default="", max_length=500)
    target_part: str = Field(default="", max_length=500)
    intent: str = Field(default="", max_length=1000)
    overlay_hint: str = Field(default="", max_length=200)
    audio_response: str = Field(default="", max_length=2000)
    image: Optional[str] = Field(default=None, description="Baseline / start-of-task JPEG (base64)")
    image_completion: Optional[str] = Field(
        default=None,
        description="Frame when task was marked complete (base64)",
    )
    progress_snapshots: list[str] = Field(
        default_factory=list,
        description="Optional time-ordered JPEGs during tracking (base64)",
    )

    @field_validator("progress_snapshots")
    @classmethod
    def cap_snapshots(cls, v: list[str]) -> list[str]:
        return v[:12]


class CorrectionEntryRequest(BaseModel):
    """One user correction photo plus a caption explaining what it shows."""

    image: str = Field(..., min_length=10, description="Base64 JPEG")
    caption: str = Field(default="", max_length=500)


class MemoryPatchRequest(BaseModel):
    """Correct stored guidance; optional note + captioned images; server builds a LEARNING_SUMMARY digest."""

    overlay_hint: Optional[str] = Field(default=None, max_length=200)
    audio_response: Optional[str] = Field(default=None, max_length=2000)
    correction_note: Optional[str] = Field(
        default=None,
        max_length=3000,
        description="Why the original guidance was wrong; folded into digest + LEARNED_CONTEXT.",
    )
    correction_entries: Optional[list[CorrectionEntryRequest]] = Field(
        default=None,
        description="Photos + captions. None=leave unchanged, []=clear all correction photos.",
    )
    correction_images: Optional[list[str]] = Field(
        default=None,
        description="Legacy: base64 JPEGs without captions. Use correction_entries when possible.",
    )

    @field_validator("correction_images")
    @classmethod
    def cap_correction_images(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return None
        return v[:8]

    @field_validator("correction_entries")
    @classmethod
    def cap_correction_entries(cls, v: list[CorrectionEntryRequest] | None) -> list[CorrectionEntryRequest] | None:
        if v is None:
            return None
        return v[:8]


class CompletionRequest(BaseModel):
    image: str = Field(..., description="Base64-encoded JPEG — current webcam frame")
    reference_image: Optional[str] = Field(
        default=None,
        description="Optional base64 JPEG from the original Scan (before/after comparison)",
    )
    task_context: str = Field(
        ...,
        min_length=1,
        max_length=4000,
        description="Original question, object, target part, and guidance text for the task to verify",
    )
