# Sight-Line — pitch & stories

Use the **one-liner** everywhere. Pick **one story block** per conversation (judge, sponsor, user test) so the narrative stays tight.

---

## One-liner

**Sight-Line turns your phone’s camera into a real-time coach for physical objects: you ask in plain language, it locks onto the part that matters, guides you step by step, and remembers what worked next time.**

---

## Story — the user problem (emotion + stakes)

People don’t struggle because they’re lazy—they struggle because **instructions are generic**. Manuals assume you already know which tab, clip, or cap is the “right” control. We tell the story of someone standing in front of an object with a vague goal (“open this,” “find the reset”) and **no mental map** of the thing in their hands. Sight-Line is the moment the app **points to the exact affordance** and speaks the shortest possible next move—like a patient expert over your shoulder, not a wall of text.

---

## Story — the demo arc (what to show live)

1. **Ask** a concrete question about something in frame (e.g. open, remove, adjust).
2. **Scan** — model identifies object + target part; overlay and short spoken line appear.
3. **Track** — box stays on the part while you move; occasional **completion checks** without killing the flow.
4. **Done** — task completes; **memory curator** decides if the session is worth saving (quality gate).
5. **Next time** — a similar question pulls **learned context** + reference frames so the model isn’t starting from zero.
6. **Optional punch** — **Edit memory**: captioned correction photos on the site → **digest** into text so we don’t stuff raw images into every future prompt.

*Pitch line for the arc:* “It’s not a one-shot demo—it’s a loop: see → guide → finish → learn → do better on the next scan.”

---

## Story — Unkey (API keys, limits, trust)

Our backend is **multi-step and model-heavy** (scan, complete, learn, digest). We can’t ship that without **real API protection**. **Unkey** is the story of **one integration** that gives us **verify**, **revocation**, **rate limits**, and **visibility** in the dashboard—without baking secrets into the client or pretending a static key is enough for production. We surface **429** and **rate-limit headers** so the app **retries gracefully** instead of “failing” in front of a judge. *Message:* Unkey isn’t a checkbox—it’s how we prove we’re building something **shippable**, not a script.

---

## Story — learning & memory (not dumb context stuffing)

**Old story we reject:** “We’ll paste ten images into the prompt every time.” That’s expensive, noisy, and fragile.

**Our story:** After a good session, a **curator pass** decides what’s worth storing. When the user **corrects** a bad memory, they add **short captions** to photos taken **on the site**; a **digest step** compresses that into a **learning summary** text. Future scans pull **compact learned context**—not a pile of raw images on every request. *Message:* The system **learns like a product**, not like a hacky prompt.

---

## Story — technical credibility (one breath)

**Stack:** FastAPI + Gemini vision, Next.js, **SQLite** learning store with images on disk, **Unkey** on the gate, **CORS** and **client retries** tuned for demo reliability. *Message:* We didn’t pick novelty for novelty—we picked **inspectable paths** (memory table, digest, reference frames) and **operator-friendly** behavior (retries, rate limits, clear errors).

---

## Story — why now (timing)

Multimodal models are finally **fast enough** to close the loop **live**, but **raw intelligence isn’t enough**—you need **anchoring** (what part?), **persistence** (what worked?), and **guardrails** (keys, limits, safe copy). Sight-Line is the story of tying those together for **physical tasks** everyone already does—and hates doing twice.

---

## 3-minute demo (script + timing)

**Goal:** Problem → live loop → learning → one “wow” detail → close. **~45 seconds** of buffer if the model is slow—trim the optional minute.

| Time | What you show | What you say (guide, not word-for-word) |
|------|----------------|----------------------------------------|
| **0:00–0:25** | App open, camera on, object in frame | “Generic manuals don’t tell you *which* control matters. We lock onto the **part** you mean from a **plain-language question**—then we don’t let go.” |
| **0:25–1:15** | Type question → **Scan** → overlay + line → **move the object** while tracking | “**Scan** finds object + target. The box **tracks** so guidance stays on the right affordance—not a paragraph of guesswork.” *(If tracking shines here, pause 2 sec—silence reads as confidence.)* |
| **1:15–1:50** | Let **completion** fire (or trigger the check you use for “done”) → brief success message | “When the task looks **done**, we **verify** it—then a **curator** decides if this session is worth **remembering**. Low-value runs don’t pollute memory.” |
| **1:50–2:25** | Open **Learning memory** (`/memory`): table + graph, **one line** on learned context | “Next similar question pulls **learned context** and **reference frames**—we’re not cold-starting every time.” |
| **2:25–2:50** *(pick one)* | **A)** Memory **Edit**: camera capture + caption → save → **Learning summary** column **or** **B)** Unkey dashboard: verifies / key | **A:** “Corrections use **captioned photos**; we **digest** them to text—no dumping raw images into every prompt.” **B:** “**Unkey** verifies every API call—keys, limits, dashboard—this is **shippable**, not a demo key taped on.” |
| **2:50–3:00** | Slide to landing or hold on best screen | “**Sight-Line**: see → guide → finish → **learn** → do better on the next scan. Questions?” |

**If you’re short on time:** Drop the graph explanation; show memory table + one **Edit** screenshot path **or** Unkey for 15 seconds, not both.

**If the API hiccups:** Your client **retries**—stay calm, narrate “we built in backoff for exactly this,” then continue. Have a **5-second screen recording** as last resort.

**Pre-flight (night before):** API key in env, backend up, **same object** rehearsed once, browser tab **Memory** pre-loaded in background, screen **Do Not Disturb** on.

---

## Quick copy-paste: 30 seconds

> Sight-Line uses your camera to find the **exact part** you care about on a real object and **talks you through** the next physical step. When you finish, it **learns** what worked— and if we got something wrong, you can **correct it** with captioned photos; we **distill** that into text for next time. The API is protected with **Unkey** so keys, limits, and usage are real-product grade, not demo fiction.

---

## Tools you can mention (optional)

- **Augment Remote MCP (`auggie`)** — Cursor + remote MCP against Augment’s API for GitHub-indexed / cross-repo context without a full local tree. Setup: see [`docs/AUGMENT_MCP.md`](docs/AUGMENT_MCP.md). *One-liner:* “We used Augment’s remote MCP in Cursor so we could reason over org repos from the editor.”

---

*Edit the sections above to match your voice; keep one “story” per sponsor or judge so the pitch stays memorable.*
