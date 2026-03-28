import base64
import json

from models.response import ScanResponse, BoundingBox
from prompts.scan_prompt import SYSTEM_PROMPT
from config import settings
from services.llm_client import generate_multimodal

_ZERO_BOX = BoundingBox(x=0.0, y=0.0, width=0.0, height=0.0)

_CAP_HINT = ("cap", "lid", "cover", "top", "mouth", "spout", "thread", "seal", "closure")


def _clip_box_inside(outer: dict, inner: dict) -> dict:
    """Clamp inner {x,y,width,height} to be fully inside outer (normalized 0-1)."""
    ox, oy, ow, oh = outer["x"], outer["y"], outer["width"], outer["height"]
    ix, iy, iw, ih = inner["x"], inner["y"], inner["width"], inner["height"]
    x1 = max(ix, ox)
    y1 = max(iy, oy)
    x2 = min(ix + iw, ox + ow)
    y2 = min(iy + ih, oy + oh)
    w = max(0.0, x2 - x1)
    h = max(0.0, y2 - y1)
    return {"x": x1, "y": y1, "width": w, "height": h}


def _normalize_target_box(parsed: dict) -> None:
    """Ensure target lies inside object; fix common mistake of duplicating whole-object box for a part."""
    ob = parsed.get("object_bounding_box") or {}
    tb = parsed.get("target_bounding_box") or {}
    if not all(k in ob for k in ("x", "y", "width", "height")):
        return
    if not all(k in tb for k in ("x", "y", "width", "height")):
        return

    o_area = max(0.0, ob["width"] * ob["height"])
    t_area = max(0.0, tb["width"] * tb["height"])
    part = (parsed.get("target_part") or "").lower()

    clipped = _clip_box_inside(ob, tb)
    if clipped["width"] > 1e-6 and clipped["height"] > 1e-6:
        parsed["target_bounding_box"] = clipped
        tb = clipped
        t_area = tb["width"] * tb["height"]

    if o_area < 1e-8:
        return

    # Model often returns the full object for both boxes when the part is "cap" — use top band of object.
    if t_area >= 0.78 * o_area and any(h in part for h in _CAP_HINT):
        band_h = min(ob["height"] * 0.4, ob["height"])
        parsed["target_bounding_box"] = {
            "x": ob["x"],
            "y": ob["y"],
            "width": ob["width"],
            "height": max(0.02, band_h),
        }


class VisionAdapter:
    def __init__(self):
        pass

    async def analyze(
        self,
        image_b64: str,
        question: str,
        learning_context: str = "",
        reference_images: list[bytes] | None = None,
    ) -> ScanResponse:
        """
        Send image + question to Gemini, return structured ScanResponse.
        Optional reference_images are prior-session JPEGs for visual retrieval; the live frame is last.
        Uses asyncio.to_thread because the Gemini SDK is synchronous.
        """
        try:
            image_bytes = base64.b64decode(image_b64)
        except Exception:
            return ScanResponse(
                object_type="unknown",
                target_part="unknown",
                intent="unknown",
                audio_response="I couldn't read the image. Please try again.",
                object_bounding_box=_ZERO_BOX,
                target_bounding_box=_ZERO_BOX,
                confidence=0.0,
                safety_flag="safe",
                error="Failed to decode base64 image.",
            )

        live_part = {"mime_type": "image/jpeg", "data": image_bytes}
        refs = reference_images or []

        def _parts() -> list:
            chunks: list = []
            if learning_context and learning_context.strip():
                chunks.append(learning_context.strip())
            if refs:
                chunks.append(
                    "REFERENCE images below are from earlier completed tasks (visual memory). "
                    "Use them only to recognize object type or layout when they match; "
                    "ignore them if they do not match the live scene."
                )
                for raw in refs:
                    chunks.append({"mime_type": "image/jpeg", "data": raw})
            chunks.append(
                "--- LIVE CAMERA — base all JSON bounding boxes and guidance ONLY on this next image ---"
            )
            chunks.append(live_part)
            chunks.append(f"User question:\n{question.strip()}")
            return chunks

        try:
            raw = await generate_multimodal(
                stage="scan",
                system_instruction=SYSTEM_PROMPT,
                parts=_parts(),
                temperature=0.2,
                max_output_tokens=400,
                response_json=True,
            )
        except TimeoutError:
            return ScanResponse(
                object_type="unknown",
                target_part="unknown",
                intent="unknown",
                audio_response="The AI took too long. Please try again.",
                object_bounding_box=_ZERO_BOX,
                target_bounding_box=_ZERO_BOX,
                confidence=0.0,
                safety_flag="safe",
                error="Vision model timed out.",
            )
        except Exception as e:
            return ScanResponse(
                object_type="unknown",
                target_part="unknown",
                intent="unknown",
                audio_response="Something went wrong. Please try again.",
                object_bounding_box=_ZERO_BOX,
                target_bounding_box=_ZERO_BOX,
                confidence=0.0,
                safety_flag="safe",
                error=f"Vision model error: {str(e)}",
            )

        try:
            clean_raw = raw.strip()
            if clean_raw.startswith("```"):
                lines = clean_raw.split("\n")
                if len(lines) > 2:
                    clean_raw = "\n".join(lines[1:-1]).strip()
            parsed = json.loads(clean_raw)
        except json.JSONDecodeError:
            print("Failed to parse this raw output:", raw)
            return ScanResponse(
                object_type="unknown",
                target_part="unknown",
                intent="unknown",
                audio_response="I had trouble understanding the response. Please try again.",
                object_bounding_box=_ZERO_BOX,
                target_bounding_box=_ZERO_BOX,
                confidence=0.0,
                safety_flag="safe",
                error="Failed to parse model JSON output.",
            )

        # Parse Gemini's native [ymin, xmin, ymax, xmax] arrays back into {x,y,w,h} normalized to 0-1
        for box_key in ["object_bounding_box", "target_bounding_box"]:
            bbox_raw = parsed.get(box_key, [])
            if isinstance(bbox_raw, list) and len(bbox_raw) == 4:
                ymin, xmin, ymax, xmax = [max(0, min(1000, int(val))) for val in bbox_raw]
                parsed[box_key] = {
                    "x": xmin / 1000.0,
                    "y": ymin / 1000.0,
                    "width": (xmax - xmin) / 1000.0,
                    "height": (ymax - ymin) / 1000.0,
                }
            else:
                parsed[box_key] = {"x": 0.0, "y": 0.0, "width": 0.0, "height": 0.0}

        _normalize_target_box(parsed)

        hint = parsed.get("overlay_hint")
        parsed["overlay_hint"] = (str(hint).strip() if hint is not None else "")[:160]

        return ScanResponse(**parsed)
