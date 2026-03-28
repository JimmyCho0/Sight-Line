from pydantic import BaseModel, Field
from typing import Optional


class BoundingBox(BaseModel):
    x: float = Field(..., ge=0.0, le=1.0, description="Normalized x of top-left corner")
    y: float = Field(..., ge=0.0, le=1.0, description="Normalized y of top-left corner")
    width: float = Field(..., ge=0.0, le=1.0, description="Normalized width")
    height: float = Field(..., ge=0.0, le=1.0, description="Normalized height")


class ScanResponse(BaseModel):
    object_type: str
    target_part: str
    intent: str
    audio_response: str
    overlay_hint: str = Field(
        default="",
        max_length=160,
        description="Very short imperative text for on-screen AR label (e.g. Twist to open)",
    )
    object_bounding_box: BoundingBox
    target_bounding_box: BoundingBox
    confidence: float = Field(..., ge=0.0, le=1.0)
    safety_flag: str = Field(..., pattern="^(safe|caution|unsafe)$")
    error: Optional[str] = None


class MemoryItem(BaseModel):
    id: str
    created_at: float
    question: str
    object_type: str
    target_part: str
    intent: str
    overlay_hint: str
    audio_response: str
    has_image: bool = False
    correction_note: str = ""
    correction_digest: str = ""


class MemoryListResponse(BaseModel):
    memories: list[MemoryItem]


class LearnMemoryResponse(BaseModel):
    id: str = ""
    memories_total: int
    stored: bool = True
    curator_note: Optional[str] = None


class CompletionResponse(BaseModel):
    task_complete: bool
    completion_message: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    error: Optional[str] = None
