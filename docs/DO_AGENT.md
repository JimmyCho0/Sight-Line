# DigitalOcean Gradient agent (vs Gemini)

Sight-Line can route **different pipeline stages** to **Google Gemini** or your **DigitalOcean agent** HTTP API.

## Per-stage routing (recommended)

| Stage | Env var | Default | Typical choice |
|--------|---------|---------|----------------|
| Scan (live camera) | `LLM_BACKEND_SCAN` | `gemini` | **gemini** — low latency |
| Task completion check | `LLM_BACKEND_COMPLETION` | `gemini` | **gemini** |
| Memory curator (before SQLite) | `LLM_BACKEND_MEMORY_CURATOR` | `do_agent` | **do_agent** — OK if slower |
| Correction photo digest | `LLM_BACKEND_CORRECTION_DIGEST` | `do_agent` | **do_agent** |

Override **everything** with one value: `LLM_BACKEND_ALL=gemini` or `LLM_BACKEND_ALL=do_agent`.  
Legacy: `VISION_BACKEND` behaves like `LLM_BACKEND_ALL` if set.

## Credentials

- **Gemini:** `GEMINI_API_KEY` (required for any stage using `gemini`).
- **DO agent:** `DO_AGENT_BASE_URL`, `DO_AGENT_API_KEY` (required for any stage using `do_agent`).  
  Create keys under **Agent → Settings → Endpoint Access Keys**.

## Example: fast interactive + slow memory on DO

```env
GEMINI_API_KEY=AIza...
DO_AGENT_BASE_URL=https://YOUR-SUBDOMAIN.agents.do-ai.run
DO_AGENT_API_KEY=your_endpoint_access_key
DO_AGENT_MODEL=ignored

LLM_BACKEND_SCAN=gemini
LLM_BACKEND_COMPLETION=gemini
LLM_BACKEND_MEMORY_CURATOR=do_agent
LLM_BACKEND_CORRECTION_DIGEST=do_agent
```

## HTTP API

`POST {DO_AGENT_BASE_URL}/api/v1/chat/completions?agent=true` with `Authorization: Bearer …`.  
See [Agent inference API](https://docs.digitalocean.com/reference/api/reference/agent-inference/).

## Vision

Any stage that sends **images** needs a **multimodal** model on that backend. If DO’s model is text-only, set `LLM_BACKEND_MEMORY_CURATOR=gemini` (or fix the model in DO).

## JSON

Scan, completion, and memory curator expect **JSON** output. The client uses Gemini JSON mode or `response_format: json_object` on DO when supported.
