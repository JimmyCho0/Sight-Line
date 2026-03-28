"""API key verification via Unkey (https://unkey.com)."""

from __future__ import annotations

import time

import httpx
from fastapi import Header, HTTPException, Request
from starlette.responses import Response

from config import settings

_UNKEY_VERIFY_URL = "https://api.unkey.dev/v1/keys.verifyKey"

# Bypass auth when UNKEY_API_ID is a placeholder or not set
_UNKEY_CONFIGURED = bool(
    settings.UNKEY_API_ID
    and settings.UNKEY_API_ID not in ("api_...", "your_unkey_api_id", "")
)


def _retry_after_seconds(reset: int | float) -> str | None:
    """Unkey may return reset as unix ms (future) or window duration ms; normalize to Retry-After seconds."""
    if reset <= 0:
        return None
    now_ms = time.time() * 1000
    if reset > now_ms - 60_000:  # treat as absolute unix ms (with small clock skew margin)
        sec = max(1, int((reset - now_ms) / 1000))
    else:
        sec = max(1, int(reset / 1000))
    return str(sec)


def _telemetry_headers(payload: dict, *, include_retry_after: bool) -> dict[str, str]:
    """Map Unkey verify payload to standard rate-limit headers."""
    h: dict[str, str] = {}
    rl = payload.get("ratelimit")
    if not isinstance(rl, dict):
        return h
    if "limit" in rl:
        h["X-RateLimit-Limit"] = str(rl["limit"])
    if "remaining" in rl:
        h["X-RateLimit-Remaining"] = str(rl["remaining"])
    if "reset" in rl:
        h["X-RateLimit-Reset"] = str(rl["reset"])
        if include_retry_after and "reset" in rl:
            ra = _retry_after_seconds(float(rl["reset"]))
            if ra:
                h["Retry-After"] = ra
    return h


def _apply_success_headers(response: Response, payload: dict) -> None:
    for k, v in _telemetry_headers(payload, include_retry_after=False).items():
        response.headers[k] = v
    if kid := payload.get("keyId"):
        response.headers["X-Key-Id"] = str(kid)


async def verify_api_key(
    request: Request,
    response: Response,
    authorization: str = Header(default=""),
) -> str:
    """
    Verify the Bearer token via Unkey `keys.verifyKey`.

    Bypass rules (dev / hackathon):
    - If UNKEY_API_ID is not configured, all requests pass.
    - If the request comes from localhost and UNKEY_ENFORCE_LOCAL is false, all requests pass.
    - Otherwise, verify the key against Unkey and enforce key + workspace rate limits.

    On success, forwards Unkey rate-limit telemetry via `X-RateLimit-*` headers.
    On key-level rate limit, returns 429 with `Retry-After` when Unkey provides reset timing.
    """
    client_host = request.client.host if request.client else "unknown"
    is_local = client_host in ("127.0.0.1", "::1", "localhost")

    if not _UNKEY_CONFIGURED or (is_local and not settings.UNKEY_ENFORCE_LOCAL):
        return authorization.removeprefix("Bearer ").strip() or "dev-bypass"

    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token.")

    key = authorization[7:]

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                _UNKEY_VERIFY_URL,
                json={"apiId": settings.UNKEY_API_ID, "key": key},
            )
        data = resp.json() if resp.content else {}
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Could not reach auth service: {e}") from e

    if resp.status_code >= 500:
        raise HTTPException(
            status_code=503,
            detail="Auth service unavailable. Try again shortly.",
        )

    if not isinstance(data, dict):
        raise HTTPException(status_code=503, detail="Invalid auth response.")

    code = (data.get("code") or "").upper()
    valid = bool(data.get("valid", False))

    if valid:
        _apply_success_headers(response, data)
        return key

    # valid is false — distinguish rate limits from bad keys (Unkey encodes reason in `code`)
    if code in ("RATE_LIMITED", "RATE_LIMIT", "OVER_RATE_LIMIT"):
        hdrs = _telemetry_headers(data, include_retry_after=True)
        raise HTTPException(
            status_code=429,
            detail="API key rate limit exceeded. Try again later.",
            headers=hdrs,
        )

    raise HTTPException(status_code=401, detail="Invalid or expired API key.")
