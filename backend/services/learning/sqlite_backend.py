import asyncio
import base64
import json
import re
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any

from config import settings


def _tokenize(text: str) -> set[str]:
    return {w.lower() for w in re.findall(r"[a-zA-Z0-9]+", text) if len(w) > 1}


def _repo_root() -> Path:
    return Path(__file__).resolve().parent.parent.parent


def _db_path() -> Path:
    base = _repo_root() / "data"
    base.mkdir(parents=True, exist_ok=True)
    return base / "sightline_learning.db"


def _images_dir() -> Path:
    d = _repo_root() / "data" / "learning_images"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _init_db(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS memories (
            id TEXT PRIMARY KEY,
            created_at REAL NOT NULL,
            question TEXT NOT NULL,
            object_type TEXT NOT NULL,
            target_part TEXT NOT NULL,
            intent TEXT NOT NULL,
            overlay_hint TEXT NOT NULL,
            audio_response TEXT NOT NULL,
            image_path TEXT
        )
        """
    )
    conn.commit()
    _migrate(conn)


def _parse_correction_entries(raw: str | None) -> list[dict[str, str]]:
    """JSON: [{path, caption}, ...] or legacy [path, ...]."""
    if not raw:
        return []
    try:
        data = json.loads(raw) if isinstance(raw, str) else []
    except json.JSONDecodeError:
        return []
    if not data:
        return []
    out: list[dict[str, str]] = []
    for item in data:
        if isinstance(item, str):
            out.append({"path": item, "caption": ""})
        elif isinstance(item, dict):
            p = str(item.get("path") or "").strip()
            if p:
                out.append({"path": p, "caption": str(item.get("caption") or "")[:500]})
    return out


def _migrate(conn: sqlite3.Connection) -> None:
    cur = conn.execute("PRAGMA table_info(memories)")
    cols = {row[1] for row in cur.fetchall()}
    for name, ddl in (
        ("completion_image_path", "TEXT"),
        ("curator_reflection", "TEXT"),
        ("progress_snapshot_paths", "TEXT"),
        ("correction_note", "TEXT"),
        ("correction_image_paths", "TEXT"),
        ("correction_digest", "TEXT"),
    ):
        if name not in cols:
            conn.execute(f"ALTER TABLE memories ADD COLUMN {name} {ddl}")
    conn.commit()


class SqliteLearningBackend:
    """
    Local SQLite + optional JPEG files under backend/data/.
    Swap for a DigitalOcean Agent / Postgres implementation using the same protocol.
    """

    def __init__(self) -> None:
        self._db = str(_db_path())

    def _record_sync(self, fields: dict[str, Any]) -> str:
        mid = str(uuid.uuid4())
        ts = float(fields.get("created_at", time.time()))
        question = str(fields.get("question", ""))[:2000]
        object_type = str(fields.get("object_type", ""))[:500]
        target_part = str(fields.get("target_part", ""))[:500]
        intent = str(fields.get("intent", ""))[:1000]
        overlay_hint = str(fields.get("overlay_hint", ""))[:200]
        audio_response = str(fields.get("audio_response", ""))[:2000]
        image_b64 = fields.get("image")

        image_path: str | None = None
        if image_b64 and settings.LEARNING_SAVE_IMAGES:
            try:
                raw = base64.b64decode(image_b64)
                if len(raw) > 500:
                    path = _images_dir() / f"{mid}.jpg"
                    path.write_bytes(raw)
                    image_path = str(path.relative_to(_repo_root()))
            except Exception:
                image_path = None

        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)

            completion_b64 = fields.get("image_completion")
            snap_b64s = fields.get("progress_snapshots") or []
            if isinstance(snap_b64s, str):
                snap_b64s = []

            completion_path: str | None = None
            if completion_b64 and settings.LEARNING_SAVE_IMAGES:
                try:
                    raw_c = base64.b64decode(completion_b64)
                    if len(raw_c) > 500:
                        p_c = _images_dir() / f"{mid}_complete.jpg"
                        p_c.write_bytes(raw_c)
                        completion_path = str(p_c.relative_to(_repo_root()))
                except Exception:
                    completion_path = None

            progress_paths: list[str] = []
            if snap_b64s and settings.LEARNING_SAVE_IMAGES:
                for i, sb64 in enumerate(snap_b64s[:12]):
                    try:
                        raw_s = base64.b64decode(sb64)
                        if len(raw_s) > 500:
                            p_s = _images_dir() / f"{mid}_p{i}.jpg"
                            p_s.write_bytes(raw_s)
                            progress_paths.append(str(p_s.relative_to(_repo_root())))
                    except Exception:
                        continue

            cr = fields.get("curator_reflection")
            if cr is not None and str(cr).strip():
                curator_note = str(cr).strip()[:2000]
            else:
                curator_note = None
            progress_json = json.dumps(progress_paths) if progress_paths else None

            conn.execute(
                """
                INSERT INTO memories (id, created_at, question, object_type, target_part,
                    intent, overlay_hint, audio_response, image_path, completion_image_path,
                    curator_reflection, progress_snapshot_paths)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    mid,
                    ts,
                    question,
                    object_type,
                    target_part,
                    intent,
                    overlay_hint,
                    audio_response,
                    image_path,
                    completion_path,
                    curator_note,
                    progress_json,
                ),
            )
            conn.commit()
        finally:
            conn.close()
        return mid

    async def record_memory(self, **fields: Any) -> str:
        return await asyncio.to_thread(self._record_sync, dict(fields))

    def _score_memories_sync(self, question: str, pool_limit: int = 200) -> list[tuple[float, dict[str, Any]]]:
        q_words = _tokenize(question)
        if not q_words:
            return []

        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            cur = conn.execute(
                "SELECT * FROM memories ORDER BY created_at DESC LIMIT ?",
                (pool_limit,),
            )
            cols = [d[0] for d in cur.description] if cur.description else []
            rows = cur.fetchall()
        finally:
            conn.close()

        scored: list[tuple[float, dict[str, Any]]] = []
        for row in rows:
            d = dict(zip(cols, row))
            mq = d.get("question") or ""
            mw = _tokenize(mq)
            overlap = len(q_words & mw)
            ot = (d.get("object_type") or "").lower()
            bonus = sum(0.5 for w in q_words if w in ot)
            score = overlap + bonus
            if score > 0:
                scored.append((score, d))

        scored.sort(key=lambda x: -x[0])
        return scored

    def _build_learning_bundle_sync(
        self,
        question: str,
        context_limit: int = 3,
        ref_image_max: int = 2,
    ) -> tuple[str, list[bytes]]:
        if not settings.LEARNING_ENABLED:
            return "", []
        scored = self._score_memories_sync(question)
        if not scored:
            return "", []

        picked = [x[1] for x in scored[:context_limit]]
        lines = [
            "LEARNED_CONTEXT (auto-collected from past completed tasks — use only if clearly relevant):"
        ]
        for i, m in enumerate(picked, 1):
            qprev = (m.get("question") or "")[:120]
            base = (
                f'{i}. Object: {m.get("object_type", "")} | Part: {m.get("target_part", "")} | '
                f'Hint: {m.get("overlay_hint", "")} | Earlier Q: {qprev}'
            )
            digest = (m.get("correction_digest") or "").strip()
            cn = (m.get("correction_note") or "").strip()
            if digest:
                base += f" | LEARNING_SUMMARY (distilled user correction): {digest[:900]}"
            elif cn:
                base += f" | USER_CORRECTION (trust over hint if they conflict): {cn[:500]}"
            lines.append(base)
        text = "\n".join(lines)

        ref_images: list[bytes] = []
        root = _repo_root()
        cap = max(0, min(ref_image_max, settings.LEARNING_REFERENCE_IMAGES_MAX))
        for _, d in scored:
            if len(ref_images) >= cap:
                break
            for key in ("image_path", "completion_image_path"):
                if len(ref_images) >= cap:
                    break
                rel = d.get(key)
                if not rel:
                    continue
                path = root / str(rel)
                if not path.is_file():
                    continue
                try:
                    raw = path.read_bytes()
                    if len(raw) > 500:
                        ref_images.append(raw)
                except OSError:
                    continue
            # User correction photos are NOT re-injected as raw refs every Scan — use LEARNING_SUMMARY text only.

        return text, ref_images

    def _build_context_sync(self, question: str, limit: int) -> str:
        text, _ = self._build_learning_bundle_sync(question, context_limit=limit, ref_image_max=0)
        return text

    async def build_context_for_question(self, question: str, limit: int = 3) -> str:
        return await asyncio.to_thread(self._build_context_sync, question, limit)

    async def build_learning_bundle_for_question(self, question: str) -> tuple[str, list[bytes]]:
        return await asyncio.to_thread(
            self._build_learning_bundle_sync,
            question,
            3,
            settings.LEARNING_REFERENCE_IMAGES_MAX,
        )

    def _count_sync(self) -> int:
        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            cur = conn.execute("SELECT COUNT(*) FROM memories")
            row = cur.fetchone()
            return int(row[0]) if row else 0
        finally:
            conn.close()

    async def count_memories(self) -> int:
        return await asyncio.to_thread(self._count_sync)

    def _list_sync(self, limit: int = 200) -> list[dict[str, Any]]:
        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            cur = conn.execute(
                """
                SELECT id, created_at, question, object_type, target_part, intent,
                       overlay_hint, audio_response, image_path, completion_image_path,
                       correction_note, correction_digest
                FROM memories ORDER BY created_at DESC LIMIT ?
                """,
                (limit,),
            )
            cols = [d[0] for d in cur.description] if cur.description else []
            rows = cur.fetchall()
        finally:
            conn.close()

        out: list[dict[str, Any]] = []
        for row in rows:
            d = dict(zip(cols, row))
            d["has_image"] = bool(d.get("image_path") or d.get("completion_image_path"))
            out.append(d)
        return out

    async def list_memories(self, limit: int = 200) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self._list_sync, limit)

    def _unlink_files_for_row(self, d: dict[str, Any]) -> None:
        root = _repo_root()
        for key in ("image_path", "completion_image_path"):
            rel = d.get(key)
            if not rel:
                continue
            p = root / str(rel)
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass
        raw = d.get("progress_snapshot_paths")
        if raw:
            try:
                paths = json.loads(raw) if isinstance(raw, str) else []
                for rel in paths:
                    if not rel:
                        continue
                    p = root / str(rel)
                    try:
                        p.unlink(missing_ok=True)
                    except OSError:
                        pass
            except (json.JSONDecodeError, TypeError):
                pass
        raw_c = d.get("correction_image_paths")
        if raw_c:
            for ent in _parse_correction_entries(str(raw_c) if raw_c else None):
                rel = ent.get("path")
                if not rel:
                    continue
                p = root / str(rel)
                try:
                    p.unlink(missing_ok=True)
                except OSError:
                    pass

    def _get_row_sync(self, mid: str) -> dict[str, Any] | None:
        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            cur = conn.execute("SELECT * FROM memories WHERE id = ?", (mid,))
            cols = [x[0] for x in cur.description] if cur.description else []
            row = cur.fetchone()
            if not row:
                return None
            return dict(zip(cols, row))
        finally:
            conn.close()

    def _delete_memory_sync(self, mid: str) -> bool:
        d = self._get_row_sync(mid)
        if not d:
            return False
        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            conn.execute("DELETE FROM memories WHERE id = ?", (mid,))
            conn.commit()
        finally:
            conn.close()
        self._unlink_files_for_row(d)
        return True

    async def delete_memory(self, memory_id: str) -> bool:
        return await asyncio.to_thread(self._delete_memory_sync, memory_id)

    def _unlink_correction_files_only(self, correction_paths_json: str | None) -> None:
        if not correction_paths_json:
            return
        root = _repo_root()
        for ent in _parse_correction_entries(correction_paths_json):
            rel = ent.get("path")
            if not rel:
                continue
            p = root / str(rel)
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass

    def _patch_memory_sync(
        self,
        mid: str,
        overlay_hint: str | None = None,
        audio_response: str | None = None,
        correction_note: str | None = None,
        correction_entries: list[dict[str, Any]] | None = None,
        correction_images_b64: list[str] | None = None,
    ) -> bool:
        row = self._get_row_sync(mid)
        if not row:
            return False

        has_update = (
            overlay_hint is not None
            or audio_response is not None
            or correction_note is not None
            or correction_entries is not None
            or correction_images_b64 is not None
        )
        if not has_update:
            return False

        oh = str(row.get("overlay_hint") or "")[:200]
        ar = str(row.get("audio_response") or "")[:2000]
        if overlay_hint is not None:
            oh = str(overlay_hint)[:200]
        if audio_response is not None:
            ar = str(audio_response)[:2000]

        cn = str(row.get("correction_note") or "").strip()
        if correction_note is not None:
            cn = str(correction_note).strip()[:3000]

        corr_json = row.get("correction_image_paths")
        digest_val: str | None = row.get("correction_digest")
        touch_photos = correction_entries is not None or correction_images_b64 is not None
        touch_note = correction_note is not None

        if touch_photos:
            self._unlink_correction_files_only(str(corr_json) if corr_json else None)
            structured: list[dict[str, str]] = []
            if settings.LEARNING_SAVE_IMAGES:
                if correction_entries:
                    for i, ent in enumerate(correction_entries[:8]):
                        b64 = ent.get("image")
                        if not b64:
                            continue
                        cap = str(ent.get("caption") or "")[:500]
                        try:
                            raw = base64.b64decode(b64)
                            if len(raw) > 500:
                                p = _images_dir() / f"{mid}_corr_{i}.jpg"
                                p.write_bytes(raw)
                                rel = str(p.relative_to(_repo_root()))
                                structured.append({"path": rel, "caption": cap})
                        except Exception:
                            continue
                elif correction_images_b64:
                    for i, b64 in enumerate(correction_images_b64[:8]):
                        try:
                            raw = base64.b64decode(b64)
                            if len(raw) > 500:
                                p = _images_dir() / f"{mid}_corr_{i}.jpg"
                                p.write_bytes(raw)
                                rel = str(p.relative_to(_repo_root()))
                                structured.append({"path": rel, "caption": ""})
                        except Exception:
                            continue
            corr_json = json.dumps(structured) if structured else None
            digest_val = None
        elif touch_note:
            digest_val = None

        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            conn.execute(
                """
                UPDATE memories SET overlay_hint = ?, audio_response = ?,
                    correction_note = ?, correction_image_paths = ?, correction_digest = ?
                WHERE id = ?
                """,
                (oh, ar, cn or None, corr_json, digest_val, mid),
            )
            conn.commit()
        finally:
            conn.close()
        return True

    def _set_correction_digest_sync(self, mid: str, text: str | None) -> bool:
        conn = sqlite3.connect(self._db)
        try:
            _init_db(conn)
            conn.execute(
                "UPDATE memories SET correction_digest = ? WHERE id = ?",
                (text if text and str(text).strip() else None, mid),
            )
            conn.commit()
        finally:
            conn.close()
        return True

    async def set_correction_digest(self, memory_id: str, text: str | None) -> bool:
        return await asyncio.to_thread(self._set_correction_digest_sync, memory_id, text)

    async def get_memory_row(self, memory_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_row_sync, memory_id)

    async def patch_memory(
        self,
        memory_id: str,
        overlay_hint: str | None = None,
        audio_response: str | None = None,
        correction_note: str | None = None,
        correction_entries: list[dict[str, Any]] | None = None,
        correction_images_b64: list[str] | None = None,
    ) -> bool:
        return await asyncio.to_thread(
            self._patch_memory_sync,
            memory_id,
            overlay_hint,
            audio_response,
            correction_note,
            correction_entries,
            correction_images_b64,
        )
