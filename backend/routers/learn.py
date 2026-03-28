from fastapi import APIRouter, Depends, HTTPException

from middleware.auth import verify_api_key
from models.request import LearnMemoryRequest, MemoryPatchRequest
from models.response import LearnMemoryResponse, MemoryItem, MemoryListResponse
from services.learning_agent_service import get_learning_agent

router = APIRouter()


@router.post("/api/learn", response_model=LearnMemoryResponse)
async def save_memory(
    request: LearnMemoryRequest,
    _: str = Depends(verify_api_key),
) -> LearnMemoryResponse:
    agent = get_learning_agent()
    outcome = await agent.record(
        question=request.question,
        object_type=request.object_type,
        target_part=request.target_part,
        intent=request.intent,
        overlay_hint=request.overlay_hint,
        audio_response=request.audio_response,
        image=request.image,
        image_completion=request.image_completion,
        progress_snapshots=request.progress_snapshots,
    )
    total = await agent.count()
    return LearnMemoryResponse(
        id=outcome.id,
        memories_total=total,
        stored=outcome.stored,
        curator_note=outcome.curator_note,
    )


@router.get("/api/learn/stats")
async def learn_stats(_: str = Depends(verify_api_key)) -> dict:
    agent = get_learning_agent()
    return {"memories_total": await agent.count()}


@router.get("/api/learn/memories", response_model=MemoryListResponse)
async def list_memories(_: str = Depends(verify_api_key)) -> MemoryListResponse:
    agent = get_learning_agent()
    raw = await agent.list_memories(limit=300)
    items: list[MemoryItem] = []
    for row in raw:
        items.append(
            MemoryItem(
                id=str(row.get("id", "")),
                created_at=float(row.get("created_at", 0)),
                question=str(row.get("question", ""))[:2000],
                object_type=str(row.get("object_type", ""))[:500],
                target_part=str(row.get("target_part", ""))[:500],
                intent=str(row.get("intent", ""))[:1000],
                overlay_hint=str(row.get("overlay_hint", ""))[:200],
                audio_response=str(row.get("audio_response", ""))[:2000],
                has_image=bool(row.get("has_image")),
                correction_note=str(row.get("correction_note") or "")[:3000],
                correction_digest=str(row.get("correction_digest") or "")[:2500],
            )
        )
    return MemoryListResponse(memories=items)


@router.delete("/api/learn/memories/{memory_id}")
async def delete_memory(
    memory_id: str,
    _: str = Depends(verify_api_key),
) -> dict:
    agent = get_learning_agent()
    ok = await agent.delete_memory(memory_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Memory not found")
    total = await agent.count()
    return {"ok": True, "memories_total": total}


@router.patch("/api/learn/memories/{memory_id}")
async def patch_memory(
    memory_id: str,
    request: MemoryPatchRequest,
    _: str = Depends(verify_api_key),
) -> dict:
    if (
        request.overlay_hint is None
        and request.audio_response is None
        and request.correction_note is None
        and request.correction_entries is None
        and request.correction_images is None
    ):
        raise HTTPException(status_code=400, detail="Nothing to update")
    agent = get_learning_agent()
    ce = None
    if request.correction_entries is not None:
        ce = [e.model_dump() for e in request.correction_entries]
    ok = await agent.patch_memory(
        memory_id,
        overlay_hint=request.overlay_hint,
        audio_response=request.audio_response,
        correction_note=request.correction_note,
        correction_entries=ce,
        correction_images=request.correction_images,
    )
    if not ok:
        raise HTTPException(status_code=404, detail="Memory not found")
    return {"ok": True}
