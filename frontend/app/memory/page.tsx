'use client';

import Link from 'next/link';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { callDeleteMemory, callListMemories, callPatchMemory } from '@/lib/api';
import { MAX_CORRECTION_IMAGES } from '@/lib/constants';
import { useWebcamCapture } from '@/hooks/useWebcamCapture';
import type { MemoryRecord } from '@/lib/types';

function fileToBase64(file: File): Promise<{ image: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = r.result as string;
      const comma = s.indexOf(',');
      resolve({
        image: comma >= 0 ? s.slice(comma + 1) : s,
        mime: file.type || 'image/jpeg',
      });
    };
    r.onerror = () => reject(new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

function shotPreviewSrc(shot: { image: string; mime?: string }): string {
  const m = shot.mime || 'image/jpeg';
  return `data:${m};base64,${shot.image}`;
}

const VB = { w: 1000, h: 580 };

function clientToSvg(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } {
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const p = pt.matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}

function clampKgNodePos(x: number, y: number, nodeR: number): { x: number; y: number } {
  const padX = 32 + nodeR;
  const padY = 40 + nodeR;
  return {
    x: Math.min(VB.w - padX, Math.max(padX, x)),
    y: Math.min(VB.h - padY, Math.max(padY, y)),
  };
}

/** Palette inspired by diagram-style KG nodes (purple / yellow / gray / teal …). */
const KG_NODE_FILLS = ['#b8a0e8', '#f5d98a', '#c8c8c8', '#6ec9c9', '#f0b080', '#a8d0ec', '#c9e89a'];

function kgNodeFill(m: MemoryRecord): string {
  const key = (m.object_type || m.id || 'x').trim();
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return KG_NODE_FILLS[h % KG_NODE_FILLS.length];
}

function kgNodeTypeLabel(m: MemoryRecord): string {
  const o = (m.object_type || '').trim() || 'Memory';
  const u = o.length > 14 ? `${o.slice(0, 12)}…` : o;
  return u.toUpperCase();
}

function kgNodeMetaLine(m: MemoryRecord): string {
  const hint = (m.overlay_hint || '').trim();
  if (hint) return hint.length > 42 ? `${hint.slice(0, 40)}…` : hint;
  const q = (m.question || '').trim();
  return q.length > 48 ? `${q.slice(0, 46)}…` : q;
}

function kgNodeRadius(degree: number): number {
  return 26 + Math.min(6, degree * 1.2);
}

function clientToWorld(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  panX: number,
  panY: number,
  zoom: number,
): { x: number; y: number } {
  const { x: sx, y: sy } = clientToSvg(svg, clientX, clientY);
  return { x: (sx - panX) / zoom, y: (sy - panY) / zoom };
}

function cubicBezierPoint(
  t: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): { x: number; y: number } {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  return {
    x: uuu * x0 + 3 * uu * t * x1 + 3 * u * tt * x2 + ttt * x3,
    y: uuu * y0 + 3 * uu * t * y1 + 3 * u * tt * y2 + ttt * y3,
  };
}

/** Cubic edge with a smooth bend + label offset from the curve (flowy arrows). */
function flowyEdge(
  x1: number,
  y1: number,
  r1: number,
  x2: number,
  y2: number,
  r2: number,
  bendSign: number,
): { d: string; lx: number; ly: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const x1e = x1 + ux * r1;
  const y1e = y1 + uy * r1;
  const x2e = x2 - ux * r2;
  const y2e = y2 - uy * r2;
  const chord = Math.hypot(x2e - x1e, y2e - y1e) || 1;
  const nx = -(y2e - y1e) / chord;
  const ny = (x2e - x1e) / chord;
  const bend = Math.min(56, chord * 0.26) * bendSign;
  const cx1 = x1e + ux * (chord / 3) + nx * bend;
  const cy1 = y1e + uy * (chord / 3) + ny * bend;
  const cx2 = x2e - ux * (chord / 3) + nx * bend;
  const cy2 = y2e - uy * (chord / 3) + ny * bend;
  const d = `M ${x1e} ${y1e} C ${cx1} ${cy1} ${cx2} ${cy2} ${x2e} ${y2e}`;
  const mid = cubicBezierPoint(0.52, x1e, y1e, cx1, cy1, cx2, cy2, x2e, y2e);
  const lx = mid.x + nx * 16;
  const ly = mid.y + ny * 16;
  return { d, lx, ly };
}

/** Overshoot easing for a bouncy layout reset (output may exceed [0,1] briefly — clamp positions after). */
function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

function tokenize(s: string): Set<string> {
  return new Set(
    (s.toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1),
  );
}

function linkReason(a: MemoryRecord, b: MemoryRecord): 'same_object' | 'similar_question' | null {
  if (a.object_type && b.object_type && a.object_type.trim() === b.object_type.trim()) {
    return 'same_object';
  }
  const wa = tokenize(a.question);
  const wb = tokenize(b.question);
  let overlap = 0;
  for (const w of wa) {
    if (wb.has(w)) overlap += 1;
  }
  if (overlap >= 2) return 'similar_question';
  return null;
}

function edgeRelLabel(rel: 'same_object' | 'similar_question'): string {
  return rel === 'same_object' ? 'SAME OBJECT TYPE' : 'SIMILAR QUESTION';
}

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editHint, setEditHint] = useState('');
  const [editAudio, setEditAudio] = useState('');
  const [editCorrectionNote, setEditCorrectionNote] = useState('');
  /** New captioned shots for this save (replaces server correction photos when touched). */
  const [correctionShots, setCorrectionShots] = useState<
    { id: string; image: string; caption: string; mime?: string }[]
  >([]);
  const [correctionShotsTouched, setCorrectionShotsTouched] = useState(false);
  const [showWebcam, setShowWebcam] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { videoRef, startCamera, stopCamera, captureFrame, cameraError } = useWebcamCapture();

  const svgRef = useRef<SVGSVGElement | null>(null);
  /** User-dragged node positions (knowledge graph); keyed by memory id */
  const [nodePos, setNodePos] = useState<Record<string, { x: number; y: number }>>({});
  const nodePosRef = useRef(nodePos);
  nodePosRef.current = nodePos;
  /** Pan + zoom (SVG root space); node coords stay in world space inside the scaled group */
  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{
    svgStart: { x: number; y: number };
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const layoutAnimRef = useRef<number | null>(null);
  const [selectedMemory, setSelectedMemory] = useState<MemoryRecord | null>(null);
  const dragRef = useRef<{
    id: string;
    pointer0: { x: number; y: number };
    node0: { x: number; y: number };
    moved: boolean;
  } | null>(null);

  const refreshList = useCallback(async () => {
    try {
      const r = await callListMemories();
      setMemories(r.memories);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load—check your connection.');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await callListMemories();
        if (!cancelled) setMemories(r.memories);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load—check your connection.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!showWebcam) {
      void stopCamera();
      return;
    }
    void startCamera();
  }, [showWebcam, startCamera, stopCamera]);

  const startEdit = (m: MemoryRecord) => {
    setActionError(null);
    setEditingId(m.id);
    setEditHint(m.overlay_hint || '');
    setEditAudio(m.audio_response || '');
    setEditCorrectionNote(m.correction_note || '');
    setCorrectionShots([]);
    setCorrectionShotsTouched(false);
    setShowWebcam(false);
    void stopCamera();
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditHint('');
    setEditAudio('');
    setEditCorrectionNote('');
    setCorrectionShots([]);
    setCorrectionShotsTouched(false);
    setShowWebcam(false);
    void stopCamera();
  };

  const saveEdit = async (id: string) => {
    setActionError(null);
    setBusyId(id);
    try {
      const patch: Parameters<typeof callPatchMemory>[1] = {
        overlay_hint: editHint,
        audio_response: editAudio,
        correction_note: editCorrectionNote,
      };
      if (correctionShotsTouched) {
        patch.correction_entries = correctionShots.map(({ image, caption }) => ({ image, caption }));
      }
      await callPatchMemory(id, patch);
      await refreshList();
      cancelEdit();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not save—try again.');
    } finally {
      setBusyId(null);
    }
  };

  const deleteMemory = async (id: string) => {
    if (!window.confirm('Remove this memory? Future scans will not use it as context.')) return;
    setActionError(null);
    setBusyId(id);
    try {
      await callDeleteMemory(id);
      if (editingId === id) cancelEdit();
      await refreshList();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not delete—try again.');
    } finally {
      setBusyId(null);
    }
  };

  const graphId = useId().replace(/[^a-zA-Z0-9]/g, '');

  const layout = useMemo(() => {
    const n = memories.length;
    const cx = VB.w / 2;
    const cy = VB.h / 2;
    const radius = Math.min(VB.w, VB.h) * Math.min(0.4, 0.3 + Math.min(n, 12) * 0.012);
    const pos = memories.map((_, i) => {
      const a = (2 * Math.PI * i) / Math.max(n, 1) - Math.PI / 2;
      return { x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) };
    });
    const edges: { i: number; j: number; rel: 'same_object' | 'similar_question' }[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const rel = linkReason(memories[i], memories[j]);
        if (rel) edges.push({ i, j, rel });
      }
    }
    const degree = new Array(n).fill(0);
    for (const e of edges) {
      degree[e.i] += 1;
      degree[e.j] += 1;
    }
    return { pos, edges, degree };
  }, [memories]);

  const memoryKey = useMemo(() => memories.map((m) => m.id).join('|'), [memories]);

  useEffect(() => {
    setNodePos((prev) => {
      const next: Record<string, { x: number; y: number }> = {};
      memories.forEach((m, i) => {
        next[m.id] = prev[m.id] ?? { x: layout.pos[i].x, y: layout.pos[i].y };
      });
      return next;
    });
  }, [memoryKey, layout]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedMemory(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    return () => {
      if (layoutAnimRef.current != null) cancelAnimationFrame(layoutAnimRef.current);
    };
  }, []);

  /** Non-passive wheel so zoom can preventDefault (page scroll). */
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || memories.length === 0) return;
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const { x: mx, y: my } = clientToSvg(svg, e.clientX, e.clientY);
      const factor = e.deltaY < 0 ? 1.09 : 1 / 1.09;
      const newZoom = Math.min(4, Math.max(0.3, v.zoom * factor));
      const worldX = (mx - v.panX) / v.zoom;
      const worldY = (my - v.panY) / v.zoom;
      setView({
        zoom: newZoom,
        panX: mx - worldX * newZoom,
        panY: my - worldY * newZoom,
      });
    };
    svg.addEventListener('wheel', onWheelNative, { passive: false });
    return () => svg.removeEventListener('wheel', onWheelNative);
  }, [memories.length]);

  const resetKnowledgeGraphLayout = useCallback(() => {
    if (layoutAnimRef.current != null) {
      cancelAnimationFrame(layoutAnimRef.current);
      layoutAnimRef.current = null;
    }
    const startSnapshot = { ...nodePosRef.current };
    const target: Record<string, { x: number; y: number }> = {};
    memories.forEach((m, i) => {
      target[m.id] = { x: layout.pos[i].x, y: layout.pos[i].y };
    });
    const t0 = performance.now();
    const duration = 560;
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = easeOutBack(t);
      setNodePos((p2) => {
        const next = { ...p2 };
        for (const m of memories) {
          const s = startSnapshot[m.id];
          const tg = target[m.id];
          if (!s || !tg) continue;
          const idx = memories.findIndex((x) => x.id === m.id);
          const deg = layout.degree[idx] ?? 0;
          const rr = kgNodeRadius(deg);
          next[m.id] = clampKgNodePos(
            s.x + (tg.x - s.x) * e,
            s.y + (tg.y - s.y) * e,
            rr,
          );
        }
        return next;
      });
      if (t < 1) {
        layoutAnimRef.current = requestAnimationFrame(tick);
      } else {
        layoutAnimRef.current = null;
      }
    };
    layoutAnimRef.current = requestAnimationFrame(tick);
  }, [memories, layout.pos, layout.degree]);

  const resetGraphView = useCallback(() => {
    setView({ zoom: 1, panX: 0, panY: 0 });
  }, []);

  const posFor = useCallback(
    (i: number) => {
      const id = memories[i]?.id;
      if (!id) return layout.pos[i];
      return nodePos[id] ?? layout.pos[i];
    },
    [memories, nodePos, layout.pos],
  );

  const handleNodePointerDown = (e: React.PointerEvent, m: MemoryRecord, i: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (layoutAnimRef.current != null) {
      cancelAnimationFrame(layoutAnimRef.current);
      layoutAnimRef.current = null;
    }
    const svg = svgRef.current;
    if (!svg) return;
    const v = viewRef.current;
    const p = clientToWorld(svg, e.clientX, e.clientY, v.panX, v.panY, v.zoom);
    const pos = posFor(i);
    dragRef.current = {
      id: m.id,
      pointer0: p,
      node0: { ...pos },
      moved: false,
    };
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handlePanPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const v = viewRef.current;
    panRef.current = {
      svgStart: clientToSvg(svg, e.clientX, e.clientY),
      startPanX: v.panX,
      startPanY: v.panY,
    };
    setPanning(true);
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent) => {
    const svg = svgRef.current;
    if (!svg) return;
    const pan = panRef.current;
    if (pan) {
      const p = clientToSvg(svg, e.clientX, e.clientY);
      const dx = p.x - pan.svgStart.x;
      const dy = p.y - pan.svgStart.y;
      setView((prev) => ({
        ...prev,
        panX: pan.startPanX + dx,
        panY: pan.startPanY + dy,
      }));
      return;
    }
    const d = dragRef.current;
    if (!d) return;
    const v = viewRef.current;
    const p = clientToWorld(svg, e.clientX, e.clientY, v.panX, v.panY, v.zoom);
    const dx = p.x - d.pointer0.x;
    const dy = p.y - d.pointer0.y;
    if (Math.hypot(dx, dy) > 5) d.moved = true;
    const idx = memories.findIndex((x) => x.id === d.id);
    const deg = idx >= 0 ? layout.degree[idx] ?? 0 : 0;
    const r = kgNodeRadius(deg);
    const next = clampKgNodePos(d.node0.x + dx, d.node0.y + dy, r);
    setNodePos((prev) => ({ ...prev, [d.id]: next }));
  };

  const handleSvgPointerUp = (e: React.PointerEvent) => {
    if (panRef.current) {
      panRef.current = null;
      setPanning(false);
      try {
        svgRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      return;
    }
    const d = dragRef.current;
    if (!d) return;
    const moved = d.moved;
    const id = d.id;
    dragRef.current = null;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!moved) {
      const m = memories.find((mm) => mm.id === id);
      if (m) setSelectedMemory(m);
    }
  };

  const handleSvgPointerCancel = (e: React.PointerEvent) => {
    panRef.current = null;
    setPanning(false);
    dragRef.current = null;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="memory-page">
      <header className="memory-header">
        <Link href="/" className="memory-back">
          ← Sight-Line
        </Link>
        <h1>Learning memory</h1>
        <p className="memory-sub">
          {loading ? 'Loading…' : `${memories.length} saved memor${memories.length === 1 ? 'y' : 'ies'}`}
        </p>
      </header>

      <section className="memory-explainer">
        <h2>How memory works</h2>
        <ul>
          <li>
            When the task is marked <strong>done</strong>, a <strong>memory curator</strong> (second model
            pass) looks at your <strong>baseline frame</strong>, <strong>completion frame</strong>, optional{' '}
            <strong>progress snapshots</strong> (~every 5s while tracking), and the planned guidance. It
            decides whether the session is worth saving and may refine the hint/script. Low-value or
            ambiguous sessions are skipped — nothing hits the database until the curator agrees.
          </li>
          <li>
            On the <strong>next Scan</strong>, similar past rows (word overlap / object type) pull{' '}
            <code>LEARNED_CONTEXT</code> text plus <strong>baseline and completion JPEGs</strong> as
            reference frames before your live image. Bounding boxes stay anchored on the live frame only.
          </li>
          <li>
            The <strong>knowledge graph</strong> connects related memories (same <strong>object type</strong> or
            at least <strong>two overlapping words</strong> in the question). <strong>Scroll</strong> to zoom,{' '}
            <strong>drag</strong> the canvas to pan, <strong>drag</strong> nodes to arrange; <strong>click</strong>{' '}
            for entity details.
          </li>
          <li>
            <strong>Edit</strong> a bad memory: fix hint/audio, write why it was wrong, then use{' '}
            <strong>Use camera</strong> on this page (or upload files). Add a <strong>caption per photo</strong>{' '}
            explaining what it shows. On save, a short <strong>learning summary</strong> is generated and stored
            — future scans use that text, not a pile of raw images in every prompt. Or <strong>Delete</strong> the
            row.
          </li>
        </ul>
      </section>

      {error && <div className="memory-error">{error}</div>}
      {actionError && <div className="memory-error">{actionError}</div>}

      {!loading && memories.length === 0 && !error && (
        <p className="memory-empty">
          No memories yet. Finish a task until the app marks it complete — the first automatic learn will
          appear here.
        </p>
      )}

      {memories.length > 0 && (
        <div className="memory-graph-wrap memory-kg-theme">
          <div className="memory-graph-head">
            <h2 className="memory-graph-title">Knowledge graph</h2>
            <div className="memory-graph-head-actions">
              <p className="memory-graph-legend">
                <span className="memory-graph-legend-line" aria-hidden />
                Scroll to zoom · drag canvas to pan · drag nodes · click for details
              </p>
              <span className="memory-graph-zoom-pct" title="Zoom level">
                {Math.round(view.zoom * 100)}%
              </span>
              <button type="button" className="memory-graph-reset" onClick={resetGraphView}>
                Reset view
              </button>
              <button type="button" className="memory-graph-reset" onClick={resetKnowledgeGraphLayout}>
                Reset layout
              </button>
            </div>
          </div>
          <div className="memory-graph-canvas">
            <svg
              ref={svgRef}
              className={`memory-graph-svg${panning ? ' memory-graph-svg--panning' : ''}`}
              viewBox={`0 0 ${VB.w} ${VB.h}`}
              preserveAspectRatio="xMidYMid meet"
              role="application"
              aria-label="Interactive knowledge graph of saved memories"
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerCancel}
            >
              <defs>
                <marker
                  id={`${graphId}-arrow`}
                  viewBox="0 0 10 10"
                  refX={9}
                  refY={5}
                  markerWidth={7}
                  markerHeight={7}
                  orient="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#1a1a1a" />
                </marker>
              </defs>
              <g transform={`translate(${view.panX} ${view.panY}) scale(${view.zoom})`}>
                <rect
                  className="memory-graph-pan-layer"
                  width={VB.w}
                  height={VB.h}
                  fill="#f7f8fa"
                  stroke="#dadce0"
                  strokeWidth={1}
                  rx={10}
                  onPointerDown={handlePanPointerDown}
                />
                {layout.edges.map((e) => {
                  const pa = posFor(e.i);
                  const pb = posFor(e.j);
                  const r1 = kgNodeRadius(layout.degree[e.i] ?? 0);
                  const r2 = kgNodeRadius(layout.degree[e.j] ?? 0);
                  const bendSign = (e.i + e.j) % 2 === 0 ? 1 : -1;
                  const se = flowyEdge(pa.x, pa.y, r1, pb.x, pb.y, r2, bendSign);
                  return (
                    <g key={`e-${e.i}-${e.j}`}>
                      <path
                        d={se.d}
                        fill="none"
                        stroke="#1a1a1a"
                        strokeWidth={1.25}
                        strokeLinecap="round"
                        markerEnd={`url(#${graphId}-arrow)`}
                        className="memory-graph-edge"
                      />
                      <text
                        x={se.lx}
                        y={se.ly}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#1a1a1a"
                        fontSize={8.5}
                        fontWeight={700}
                        letterSpacing="0.06em"
                        className="memory-graph-edge-label"
                        style={{ fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none' }}
                      >
                        {edgeRelLabel(e.rel)}
                      </text>
                    </g>
                  );
                })}
                {memories.map((m, i) => {
                  const p = posFor(i);
                  const deg = layout.degree[i] ?? 0;
                  const r = kgNodeRadius(deg);
                  const selected = selectedMemory?.id === m.id;
                  const fill = kgNodeFill(m);
                  const shortId = m.id.length > 10 ? `${m.id.slice(0, 8)}…` : m.id;
                  return (
                    <g
                      key={m.id}
                      className={`memory-node${selected ? ' memory-node--selected' : ''}`}
                      style={{ cursor: 'grab' }}
                      onPointerDown={(ev) => handleNodePointerDown(ev, m, i)}
                    >
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r}
                        fill={fill}
                        stroke={selected ? '#0a0a0a' : '#1a1a1a'}
                        strokeWidth={selected ? 2.6 : 1.75}
                        className="memory-node-core"
                      />
                      <title>
                        {m.question} — {m.object_type} / {m.target_part}
                      </title>
                      <text
                        x={p.x}
                        y={p.y - 3}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#111"
                        fontSize={9.5}
                        fontWeight={800}
                        style={{ fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none' }}
                      >
                        {kgNodeTypeLabel(m)}
                      </text>
                      <text
                        x={p.x}
                        y={p.y + 9}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#333"
                        fontSize={7.5}
                        fontWeight={600}
                        style={{ fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none' }}
                      >
                        {shortId}
                      </text>
                      <text
                        x={p.x}
                        y={p.y + r + 14}
                        textAnchor="middle"
                        fill="#555"
                        fontSize={8}
                        fontWeight={500}
                        style={{ fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none' }}
                      >
                        {kgNodeMetaLine(m)}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
          {selectedMemory && (
            <aside className="memory-kg-panel" aria-live="polite">
              <div className="memory-kg-panel-head">
                <h3 className="memory-kg-panel-title">Entity</h3>
                <button
                  type="button"
                  className="memory-kg-panel-close"
                  onClick={() => setSelectedMemory(null)}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>
              <dl className="memory-kg-panel-dl">
                <dt>Question</dt>
                <dd>{selectedMemory.question || '—'}</dd>
                <dt>Object → part</dt>
                <dd>
                  {selectedMemory.object_type || '—'} → {selectedMemory.target_part || '—'}
                </dd>
                <dt>Intent</dt>
                <dd>{selectedMemory.intent || '—'}</dd>
                <dt>Overlay hint</dt>
                <dd>{selectedMemory.overlay_hint || '—'}</dd>
                <dt>Spoken guidance</dt>
                <dd>{selectedMemory.audio_response || '—'}</dd>
                {selectedMemory.correction_note ? (
                  <>
                    <dt>Your correction note</dt>
                    <dd>{selectedMemory.correction_note}</dd>
                  </>
                ) : null}
                {(selectedMemory.correction_digest || '').trim() ? (
                  <>
                    <dt>Learning summary</dt>
                    <dd>{selectedMemory.correction_digest}</dd>
                  </>
                ) : null}
                <dt>Saved</dt>
                <dd>{new Date(selectedMemory.created_at * 1000).toLocaleString()}</dd>
                <dt>Images</dt>
                <dd>{selectedMemory.has_image ? 'Yes (baseline / completion stored)' : 'No'}</dd>
              </dl>
              <button
                type="button"
                className="memory-kg-panel-edit"
                onClick={() => {
                  startEdit(selectedMemory);
                  setSelectedMemory(null);
                }}
              >
                Edit this memory
              </button>
            </aside>
          )}
        </div>
      )}

      {memories.length > 0 && (
        <section className="memory-table-wrap">
          <h2>All memories</h2>
          <div className="memory-table-scroll">
            <table className="memory-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Question</th>
                  <th>Object / part</th>
                  <th>Hint</th>
                  <th>Image</th>
                  <th>Learning summary</th>
                  <th>Fix</th>
                </tr>
              </thead>
              <tbody>
                {memories.map((m) => (
                  <Fragment key={m.id}>
                    <tr>
                      <td>{new Date(m.created_at * 1000).toLocaleString()}</td>
                      <td>{m.question}</td>
                      <td>
                        {m.object_type} → {m.target_part}
                      </td>
                      <td>{m.overlay_hint || '—'}</td>
                      <td>{m.has_image ? 'Yes' : '—'}</td>
                      <td className="memory-digest-cell">
                        {(m.correction_digest || '').trim()
                          ? `${(m.correction_digest || '').slice(0, 72)}${
                              (m.correction_digest || '').length > 72 ? '…' : ''
                            }`
                          : '—'}
                      </td>
                      <td className="memory-actions-cell">
                        <button
                          type="button"
                          className="memory-action-btn"
                          disabled={busyId !== null}
                          onClick={() => startEdit(m)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="memory-action-btn danger"
                          disabled={busyId !== null}
                          onClick={() => void deleteMemory(m.id)}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                    {editingId === m.id && (
                      <tr className="memory-edit-row">
                        <td colSpan={7}>
                          <div className="memory-edit-fields">
                            <label className="memory-edit-label">
                              Overlay hint (2–5 words)
                              <input
                                className="memory-edit-input"
                                value={editHint}
                                onChange={(e) => setEditHint(e.target.value)}
                                placeholder="e.g. Lift the tab, then pull"
                              />
                            </label>
                            <label className="memory-edit-label">
                              Spoken guidance
                              <textarea
                                className="memory-edit-textarea"
                                value={editAudio}
                                onChange={(e) => setEditAudio(e.target.value)}
                                rows={3}
                                placeholder="What the assistant should say for similar tasks"
                              />
                            </label>
                            <label className="memory-edit-label">
                              Explain the mistake for the AI (optional)
                              <textarea
                                className="memory-edit-textarea"
                                value={editCorrectionNote}
                                onChange={(e) => setEditCorrectionNote(e.target.value)}
                                rows={3}
                                placeholder="e.g. Not a tear-off pad — lift the clip at the top first, then flip."
                              />
                            </label>
                            <div className="memory-correction-shots">
                              <p className="memory-correction-lead">
                                Add captioned photos (up to {MAX_CORRECTION_IMAGES}). On save we build a{' '}
                                <strong>learning summary</strong> for future scans — raw photos are not pasted
                                into every prompt.
                              </p>
                              {!correctionShotsTouched && (
                                <p className="memory-correction-hint">
                                  Leave this section unchanged to keep existing correction photos on the server.
                                </p>
                              )}
                              <div className="memory-webcam-row">
                                <button
                                  type="button"
                                  className="memory-action-btn"
                                  onClick={() => setShowWebcam((s) => !s)}
                                >
                                  {showWebcam ? 'Hide camera' : 'Use camera'}
                                </button>
                                {showWebcam && (
                                  <>
                                    <video
                                      ref={videoRef}
                                      className="memory-webcam-video"
                                      playsInline
                                      muted
                                      autoPlay
                                    />
                                    <button
                                      type="button"
                                      className="memory-edit-save"
                                      onClick={() => {
                                        const b64 = captureFrame();
                                        if (!b64) return;
                                        if (correctionShots.length >= MAX_CORRECTION_IMAGES) return;
                                        setCorrectionShots((prev) => [
                                          ...prev,
                                          {
                                            id: crypto.randomUUID(),
                                            image: b64,
                                            caption: '',
                                            mime: 'image/jpeg',
                                          },
                                        ]);
                                        setCorrectionShotsTouched(true);
                                      }}
                                    >
                                      Capture photo
                                    </button>
                                  </>
                                )}
                              </div>
                              {cameraError && <p className="memory-error-inline">{cameraError}</p>}
                              <label className="memory-edit-label">
                                Or upload images
                                <input
                                  type="file"
                                  accept="image/jpeg,image/jpg,image/png"
                                  multiple
                                  className="memory-file-input"
                                  onChange={(e) => {
                                    const files = e.target.files;
                                    if (!files?.length) return;
                                    void (async () => {
                                      const next = [...correctionShots];
                                      for (const f of Array.from(files)) {
                                        if (next.length >= MAX_CORRECTION_IMAGES) break;
                                        try {
                                          const { image, mime } = await fileToBase64(f);
                                          next.push({
                                            id: crypto.randomUUID(),
                                            image,
                                            caption: '',
                                            mime,
                                          });
                                        } catch {
                                          /* skip */
                                        }
                                      }
                                      setCorrectionShots(next);
                                      setCorrectionShotsTouched(true);
                                    })();
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              {correctionShots.map((shot) => (
                                <div key={shot.id} className="memory-shot-card">
                                  <img src={shotPreviewSrc(shot)} alt="" className="memory-shot-thumb" />
                                  <input
                                    className="memory-edit-input"
                                    placeholder="Caption: what this photo shows"
                                    value={shot.caption}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setCorrectionShots((prev) =>
                                        prev.map((s) => (s.id === shot.id ? { ...s, caption: v } : s)),
                                      );
                                      setCorrectionShotsTouched(true);
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="memory-edit-cancel"
                                    onClick={() => {
                                      setCorrectionShots((prev) => prev.filter((s) => s.id !== shot.id));
                                      setCorrectionShotsTouched(true);
                                    }}
                                  >
                                    Remove
                                  </button>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="memory-edit-cancel"
                                onClick={() => {
                                  setCorrectionShots([]);
                                  setCorrectionShotsTouched(true);
                                }}
                              >
                                Clear all correction photos (next save)
                              </button>
                            </div>
                            <div className="memory-edit-buttons">
                              <button
                                type="button"
                                className="memory-edit-save"
                                disabled={busyId === m.id}
                                onClick={() => void saveEdit(m.id)}
                              >
                                Save correction
                              </button>
                              <button type="button" className="memory-edit-cancel" onClick={cancelEdit}>
                                Cancel
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
