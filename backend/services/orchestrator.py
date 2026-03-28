from models.request import ScanRequest, CompletionRequest
from models.response import ScanResponse, BoundingBox, CompletionResponse
from services.vision_adapter import VisionAdapter
from services.completion_adapter import CompletionAdapter
from services.learning_agent_service import get_learning_agent

_ZERO_BOX = BoundingBox(x=0.0, y=0.0, width=0.0, height=0.0)


class Orchestrator:
    """
    v1: Single-step orchestration — validate → call adapter → validate → return.
    v2+: This becomes a Railtracks multi-step pipeline.
    """

    def __init__(self):
        self.adapter = VisionAdapter()
        self.completion_adapter = CompletionAdapter()
        self.learning = get_learning_agent()

    async def process(self, request: ScanRequest) -> ScanResponse:
        # Guard: image must have meaningful content
        if len(request.image) < 100:
            return ScanResponse(
                object_type="unknown",
                target_part="unknown",
                intent="unknown",
                audio_response="The image was empty. Please try scanning again.",
                object_bounding_box=_ZERO_BOX,
                target_bounding_box=_ZERO_BOX,
                confidence=0.0,
                safety_flag="safe",
                error="Image data is too small or missing.",
            )

        learning_context, reference_images = await self.learning.build_learning_bundle_for_question(
            request.question
        )
        result = await self.adapter.analyze(
            request.image,
            request.question,
            learning_context=learning_context,
            reference_images=reference_images,
        )

        # Post-validation: if target bbox is all zeros but confidence is high,
        # something went wrong in the model output — downgrade confidence.
        bbox = result.target_bounding_box
        if (
            bbox.x == 0.0
            and bbox.y == 0.0
            and bbox.width == 0.0
            and bbox.height == 0.0
            and result.confidence > 0.3
            and result.error is None
        ):
            result.confidence = 0.1

        return result

    async def process_completion(self, request: CompletionRequest) -> CompletionResponse:
        if len(request.image) < 100:
            return CompletionResponse(
                task_complete=False,
                completion_message="",
                confidence=0.0,
                error="Image data is too small or missing.",
            )
        return await self.completion_adapter.check(
            request.image,
            request.task_context,
            request.reference_image,
        )
