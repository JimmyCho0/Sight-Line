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

/** Physics constants for the force-directed simulation. */
const PHYS = {
  repulsion: 6000,   // Coulomb-style push between all node pairs
  springK: 0.012,    // Hooke spring stiffness along edges
  restLen: 180,      // Natural spring length (px in viewBox space)
  centerK: 0.004,    // Gentle gravity pulling every node toward canvas centre
  damping: 0.78,     // Velocity decay per tick (0–1; lower = more friction)
  stopThresh: 0.15,  // Stop the loop when max velocity drops below this
};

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

/** Short label shown inside the node below the type (replaces the useless UUID shortId). */
function kgNodeSubLabel(m: MemoryRecord): string {
  const t = (m.target_part || '').trim();
  return t.length > 16 ? `${t.slice(0, 14)}…` : t;
}

function kgNodeMetaLine(m: MemoryRecord): string {
  const hint = (m.overlay_hint || '').trim();
  if (hint) return hint.length > 30 ? `${hint.slice(0, 28)}…` : hint;
  const q = (m.question || '').trim();
  return q.length > 34 ? `${q.slice(0, 32)}…` : q;
}

function kgNodeRadius(degree: number): number {
  return 30 + Math.min(8, degree * 1.5);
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
  return rel === 'same_object' ? 'SAME TYPE' : 'SIMILAR';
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
  /** Physics simulation refs — all read/written inside rAF, never trigger re-renders directly. */
  const nodeVelRef = useRef<Record<string, { vx: number; vy: number }>>({});
  const pinnedRef = useRef<Set<string>>(new Set());
  const physicsRafRef = useRef<number | null>(null);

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

  /** Stable snapshots so the physics rAF loop can read them without stale-closure issues. */
  const layoutRef = useRef(layout);
  const memoriesRef = useRef(memories);
  layoutRef.current = layout;
  memoriesRef.current = memories;

  const memoryKey = useMemo(() => memories.map((m) => m.id).join('|'), [memories]);

  useEffect(() => {
    // Stop any running physics while we re-seed positions for new/removed nodes.
    if (physicsRafRef.current != null) {
      cancelAnimationFrame(physicsRafRef.current);
      physicsRafRef.current = null;
    }
    setNodePos((prev) => {
      const next: Record<string, { x: number; y: number }> = {};
      memories.forEach((m, i) => {
        next[m.id] = prev[m.id] ?? { x: layout.pos[i].x, y: layout.pos[i].y };
        // Give brand-new nodes a small random kick so the simulation starts visibly.
        if (!nodeVelRef.current[m.id]) {
          nodeVelRef.current[m.id] = {
            vx: (Math.random() - 0.5) * 8,
            vy: (Math.random() - 0.5) * 8,
          };
        }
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

  /**
   * Kick off the force-directed physics simulation.
   * Stable (empty deps) — reads everything via refs so it never goes stale.
   * Safe to call multiple times; exits early if already ticking.
   */
  const runPhysics = useCallback(() => {
    if (physicsRafRef.current != null) return; // already ticking

    const tick = () => {
      const pos = nodePosRef.current;
      const vel = nodeVelRef.current;
      const pinned = pinnedRef.current;
      const mems = memoriesRef.current;
      const lay = layoutRef.current;
      const n = mems.length;
      if (n === 0) { physicsRafRef.current = null; return; }

      for (const m of mems) {
        if (!vel[m.id]) vel[m.id] = { vx: 0, vy: 0 };
      }

      const fx: Record<string, number> = {};
      const fy: Record<string, number> = {};
      for (const m of mems) { fx[m.id] = 0; fy[m.id] = 0; }

      // Gentle gravity toward canvas centre.
      const cx = VB.w / 2;
      const cy = VB.h / 2;
      for (const m of mems) {
        if (!pos[m.id]) continue;
        fx[m.id] += (cx - pos[m.id].x) * PHYS.centerK;
        fy[m.id] += (cy - pos[m.id].y) * PHYS.centerK;
      }

      // Coulomb-style repulsion between every node pair.
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const ia = mems[a].id; const ib = mems[b].id;
          if (!pos[ia] || !pos[ib]) continue;
          const dx = pos[ib].x - pos[ia].x;
          const dy = pos[ib].y - pos[ia].y;
          const dist = Math.hypot(dx, dy) || 1;
          const f = PHYS.repulsion / (dist * dist);
          const ux = dx / dist; const uy = dy / dist;
          fx[ia] -= ux * f; fy[ia] -= uy * f;
          fx[ib] += ux * f; fy[ib] += uy * f;
        }
      }

      // Hooke's law spring along each edge.
      for (const edge of lay.edges) {
        const ia = mems[edge.i]?.id;
        const ib = mems[edge.j]?.id;
        if (!ia || !ib || !pos[ia] || !pos[ib]) continue;
        const dx = pos[ib].x - pos[ia].x;
        const dy = pos[ib].y - pos[ia].y;
        const dist = Math.hypot(dx, dy) || 1;
        const f = PHYS.springK * (dist - PHYS.restLen);
        const ux = dx / dist; const uy = dy / dist;
        fx[ia] += ux * f; fy[ia] += uy * f;
        fx[ib] -= ux * f; fy[ib] -= uy * f;
      }

      // Integrate velocities + positions.
      let maxV = 0;
      const next: Record<string, { x: number; y: number }> = { ...pos };
      for (const m of mems) {
        const id = m.id;
        if (pinned.has(id) || !pos[id]) { vel[id] = { vx: 0, vy: 0 }; continue; }
        const v = vel[id] ?? { vx: 0, vy: 0 };
        const nvx = (v.vx + fx[id]) * PHYS.damping;
        const nvy = (v.vy + fy[id]) * PHYS.damping;
        maxV = Math.max(maxV, Math.abs(nvx), Math.abs(nvy));
        vel[id] = { vx: nvx, vy: nvy };
        const idx = mems.findIndex((mm) => mm.id === id);
        const deg = idx >= 0 ? lay.degree[idx] ?? 0 : 0;
        next[id] = clampKgNodePos(pos[id].x + nvx, pos[id].y + nvy, kgNodeRadius(deg));
      }

      setNodePos(next);
      physicsRafRef.current = maxV > PHYS.stopThresh ? requestAnimationFrame(tick) : null;
    };

    physicsRafRef.current = requestAnimationFrame(tick);
  }, []); // stable — reads all dynamic data through refs

  const resetKnowledgeGraphLayout = useCallback(() => {
    // Stop both the easing animation and any live physics.
    if (layoutAnimRef.current != null) {
      cancelAnimationFrame(layoutAnimRef.current);
      layoutAnimRef.current = null;
    }
    if (physicsRafRef.current != null) {
      cancelAnimationFrame(physicsRafRef.current);
      physicsRafRef.current = null;
    }
    nodeVelRef.current = {};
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
        // Hand off to physics once the easing is done.
        runPhysics();
      }
    };
    layoutAnimRef.current = requestAnimationFrame(tick);
  }, [memories, layout.pos, layout.degree, runPhysics]);

  // Start physics after positions have been committed to state.
  useEffect(() => {
    if (memories.length > 0) runPhysics();
    // runPhysics is stable (empty-deps useCallback) so this is safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memoryKey]);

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
    // Pin this node so physics doesn't fight the user while dragging.
    pinnedRef.current.add(m.id);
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
    // Unpin the node and let physics resume.
    pinnedRef.current.delete(id);
    nodeVelRef.current[id] = { vx: 0, vy: 0 };
    runPhysics();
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
    // Unpin any dragged node on cancel too.
    if (dragRef.current) {
      pinnedRef.current.delete(dragRef.current.id);
      nodeVelRef.current[dragRef.current.id] = { vx: 0, vy: 0 };
      runPhysics();
    }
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
                {/* Coloured arrow markers per edge type */}
                <marker id={`${graphId}-arrow-same`} viewBox="0 0 10 10" refX={9} refY={5}
                  markerWidth={7} markerHeight={7} orient="auto" markerUnits="userSpaceOnUse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#a78bfa" />
                </marker>
                <marker id={`${graphId}-arrow-sim`} viewBox="0 0 10 10" refX={9} refY={5}
                  markerWidth={7} markerHeight={7} orient="auto" markerUnits="userSpaceOnUse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#34d399" />
                </marker>
                {/* Bloom / glow filter for nodes */}
                <filter id={`${graphId}-glow`} x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                {/* Subtle dot grid */}
                <pattern id={`${graphId}-dots`} width="32" height="32" patternUnits="userSpaceOnUse">
                  <circle cx="16" cy="16" r="1.1" fill="rgba(255,255,255,0.06)" />
                </pattern>
              </defs>
              {/* Dark SVG backdrop (outside transform so it never pans) */}
              <rect width={VB.w} height={VB.h} fill="#0d1117" rx={10} />
              <g transform={`translate(${view.panX} ${view.panY}) scale(${view.zoom})`}>
                {/* Clickable pan layer */}
                <rect
                  className="memory-graph-pan-layer"
                  width={VB.w}
                  height={VB.h}
                  fill="transparent"
                  rx={10}
                  onPointerDown={handlePanPointerDown}
                />
                {/* Dot-grid overlay */}
                <rect
                  width={VB.w}
                  height={VB.h}
                  fill={`url(#${graphId}-dots)`}
                  rx={10}
                  style={{ pointerEvents: 'none' }}
                />
                {layout.edges.map((e) => {
                  const pa = posFor(e.i);
                  const pb = posFor(e.j);
                  const r1 = kgNodeRadius(layout.degree[e.i] ?? 0);
                  const r2 = kgNodeRadius(layout.degree[e.j] ?? 0);
                  const bendSign = (e.i + e.j) % 2 === 0 ? 1 : -1;
                  const se = flowyEdge(pa.x, pa.y, r1, pb.x, pb.y, r2, bendSign);
                  const edgeColor = e.rel === 'same_object' ? '#a78bfa' : '#34d399';
                  const arrowId = e.rel === 'same_object'
                    ? `${graphId}-arrow-same`
                    : `${graphId}-arrow-sim`;
                  return (
                    <g key={`e-${e.i}-${e.j}`}>
                      {/* Soft glow halo behind the edge */}
                      <path
                        d={se.d}
                        fill="none"
                        stroke={edgeColor}
                        strokeWidth={4}
                        strokeLinecap="round"
                        strokeOpacity={0.18}
                        style={{ pointerEvents: 'none' }}
                      />
                      <path
                        d={se.d}
                        fill="none"
                        stroke={edgeColor}
                        strokeWidth={1.5}
                        strokeLinecap="round"
                        strokeOpacity={0.75}
                        markerEnd={`url(#${arrowId})`}
                        className="memory-graph-edge"
                      />
                      <text
                        x={se.lx}
                        y={se.ly}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill={edgeColor}
                        fillOpacity={0.9}
                        fontSize={8}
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
                  const subLabel = kgNodeSubLabel(m);
                  const meta = kgNodeMetaLine(m);
                  const TS = { fontFamily: 'Inter, system-ui, sans-serif', pointerEvents: 'none' as const };
                  return (
                    <g
                      key={m.id}
                      className={`memory-node${selected ? ' memory-node--selected' : ''}`}
                      style={{ cursor: 'grab' }}
                      onPointerDown={(ev) => handleNodePointerDown(ev, m, i)}
                    >
                      {/* Outer halo — soft bloom */}
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r + 9}
                        fill={fill}
                        fillOpacity={selected ? 0.26 : 0.11}
                        style={{ pointerEvents: 'none' }}
                      />
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={r}
                        fill={fill}
                        stroke={selected ? '#ffffff' : 'rgba(255,255,255,0.5)'}
                        strokeWidth={selected ? 2.8 : 1.6}
                        className="memory-node-core"
                        filter={`url(#${graphId}-glow)`}
                      />
                      <title>
                        {m.question} — {m.object_type} / {m.target_part}
                      </title>
                      {/* ── type label (main) with dark outline for contrast ── */}
                      <text
                        x={p.x}
                        y={subLabel ? p.y - 6 : p.y}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#ffffff"
                        fontSize={10}
                        fontWeight={800}
                        stroke="rgba(0,0,0,0.6)"
                        strokeWidth={3}
                        strokeLinejoin="round"
                        style={{ ...TS, paintOrder: 'stroke fill' }}
                      >
                        {kgNodeTypeLabel(m)}
                      </text>
                      {/* ── target_part sub-label ── */}
                      {subLabel && (
                        <text
                          x={p.x}
                          y={p.y + 9}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill="rgba(255,255,255,0.82)"
                          fontSize={8.5}
                          fontWeight={600}
                          stroke="rgba(0,0,0,0.5)"
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          style={{ ...TS, paintOrder: 'stroke fill' }}
                        >
                          {subLabel}
                        </text>
                      )}
                      {/* ── question / hint caption below the node ── */}
                      {meta && (
                        <text
                          x={p.x}
                          y={p.y + r + 14}
                          textAnchor="middle"
                          fill="rgba(255,255,255,0.55)"
                          fontSize={8.5}
                          fontWeight={500}
                          stroke="rgba(0,0,0,0.45)"
                          strokeWidth={2.5}
                          strokeLinejoin="round"
                          style={{ ...TS, paintOrder: 'stroke fill' }}
                        >
                          {meta}
                        </text>
                      )}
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
