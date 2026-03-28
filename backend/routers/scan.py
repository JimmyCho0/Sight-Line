import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from middleware.auth import verify_api_key
from models.request import ScanRequest
from models.response import ScanResponse, BoundingBox
from services.orchestrator import Orchestrator

router = APIRouter()

_ZERO_BOX = BoundingBox(x=0.0, y=0.0, width=0.0, height=0.0)


@router.post("/api/scan", response_model=ScanResponse)
async def scan(
    request: ScanRequest,
    _: str = Depends(verify_api_key),
) -> ScanResponse:
    """
    Receive a base64 JPEG + question, return structured guidance.
    Always returns 200 with a ScanResponse — errors are in the error field.
    HTTP 4xx/5xx are reserved for infrastructure failures.
    """
    try:
        orchestrator = Orchestrator()
        result = await orchestrator.process(request)
        return result

    except json.JSONDecodeError:
        return ScanResponse(
            object_type="unknown",
            target_part="unknown",
            intent="unknown",
            audio_response="I had trouble understanding the response. Please try again.",
            object_bounding_box=_ZERO_BOX,
            target_bounding_box=_ZERO_BOX,
            confidence=0.0,
            safety_flag="safe",
            error="Failed to parse model output.",
        )

    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail="Vision model timed out.")

    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error.")
