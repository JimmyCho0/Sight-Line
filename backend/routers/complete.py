import asyncio

from fastapi import APIRouter, Depends, HTTPException

from middleware.auth import verify_api_key
from models.request import CompletionRequest
from models.response import CompletionResponse
from services.orchestrator import Orchestrator

router = APIRouter()


@router.post("/api/complete", response_model=CompletionResponse)
async def complete_task(
    request: CompletionRequest,
    _: str = Depends(verify_api_key),
) -> CompletionResponse:
    try:
        orchestrator = Orchestrator()
        return await orchestrator.process_completion(request)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Vision model timed out.")
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error.")
