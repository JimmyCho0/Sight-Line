'use client';
import { useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { BoundingBox, ScanResponse } from '@/lib/types';
import {
  BOX_COLOR,
  BOX_LINE_WIDTH,
  BOX_FILL_ALPHA,
  TRACKING_LOSS_TIMEOUT_MS,
  TRACKING_LOW_SCORE_THRESHOLD,
  TRACKING_ACCEPT_SCORE,
  TRACKING_SEARCH_MARGIN_FRAC_MACRO,
  TRACKING_SEARCH_MIN_MARGIN_MACRO,
  TRACKING_SEARCH_MARGIN_FRAC_TARGET,
  TRACKING_SEARCH_MIN_MARGIN_TARGET,
  TRACKING_PART_PRIOR_TOP_FRAC,
  TRACKING_OVERSIZED_TARGET_AREA_RATIO,
  TRACKING_FALLBACK_CAP_TEMPLATE_FRAC,
  TRACKING_RECOVERY_ENTER_STREAK,
  TRACKING_RECOVERY_EXIT_STREAK,
  TRACKING_RECOVERY_ACCEPT_SCORE,
  TRACKING_RELOCALIZE_AFTER_MS,
  TRACKING_RELOCALIZE_COOLDOWN_MS,
  TRACKING_RECOVERY_MAX_SPAN_FRAC,
} from '@/lib/constants';

// Tracking settings
const TRACKING_EMA_ALPHA = 0.35; // Smoothing factor - higher = more responsive
const TRACKING_MAX_RELOCALIZE_FAILURES = 3;

interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TrackingState {
  macroBox: PixelBox;
  macroTemplate: ImageData;
  originalMacroTemplate: ImageData; // Keep pristine copy
  targetBox: PixelBox;
  targetTemplate: ImageData;
  originalTargetTemplate: ImageData; // Keep pristine copy
  label: string;
  overlayHint: string;
  failureStart: number | null;
  smoothedMacro: PixelBox;
  smoothedTarget: PixelBox;
  targetLowStreak: number;
  recoveryGoodStreak: number;
  recoveryMode: boolean;
  recoveryEnteredAt: number | null;
  velX: number;
  velY: number;
  lastCx: number;
  lastCy: number;
  lastRelocalizeAt: number;
  lastFrameTime: number; // For frame timing
  lastVideoTime: number; // Detect stale video frames
  relocalizeFailures: number; // Track consecutive failures
  templateDriftCount: number; // Track how many drifts have been applied
}

/** Compute step sizes for template matching - more aggressive for large templates, precise for small */
function computeMatchSteps(tw: number, th: number): { step: number; tStep: number } {
  const area = tw * th;
  // Aggressive stepping for speed - sample every Nth pixel
  if (area > 40000) return { step: 6, tStep: 8 };
  if (area > 15000) return { step: 4, tStep: 5 };
  if (area > 5000) return { step: 3, tStep: 4 };
  return { step: 2, tStep: 3 };
}

/** Clamp a box to valid canvas bounds to prevent getImageData errors */
function clampBox(box: PixelBox, canvasW: number, canvasH: number): PixelBox {
  const x = Math.max(0, Math.min(canvasW - 1, Math.round(box.x)));
  const y = Math.max(0, Math.min(canvasH - 1, Math.round(box.y)));
  const w = Math.max(1, Math.min(canvasW - x, Math.round(box.w)));
  const h = Math.max(1, Math.min(canvasH - y, Math.round(box.h)));
  return { x, y, w, h };
}

/** Safe getImageData that handles edge cases */
function safeGetImageData(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number,
): ImageData | null {
  const clamped = clampBox({ x, y, w, h }, canvasW, canvasH);
  if (clamped.w < 2 || clamped.h < 2) return null;
  try {
    return ctx.getImageData(clamped.x, clamped.y, clamped.w, clamped.h);
  } catch {
    return null;
  }
}

/** Fast SAD template matching */
function findBestMatch(
  template: ImageData,
  framePatch: ImageData,
  patchW: number,
  patchH: number,
  originX: number,
  originY: number,
  fallbackX: number,
  fallbackY: number,
): { score: number; absX: number; absY: number } {
  const tw = template.width;
  const th = template.height;
  const { step, tStep } = computeMatchSteps(tw, th);
  const d1 = template.data;
  const d2 = framePatch.data;

  if (patchH < th || patchW < tw) {
    return { score: 0, absX: fallbackX, absY: fallbackY };
  }

  let bestScore = -1;
  let bestDx = 0;
  let bestDy = 0;
  const maxDy = patchH - th;
  const maxDx = patchW - tw;

  for (let dy = 0; dy <= maxDy; dy += step) {
    for (let dx = 0; dx <= maxDx; dx += step) {
      let sad = 0;
      let n = 0;
      for (let ty = 0; ty < th; ty += tStep) {
        const rowOff1 = ty * tw;
        const rowOff2 = (dy + ty) * patchW + dx;
        for (let tx = 0; tx < tw; tx += tStep) {
          const i1 = (rowOff1 + tx) << 2;
          const i2 = (rowOff2 + tx) << 2;
          sad += Math.abs(d1[i1] - d2[i2]) + Math.abs(d1[i1 + 1] - d2[i2 + 1]) + Math.abs(d1[i1 + 2] - d2[i2 + 2]);
          n++;
        }
      }
      const score = 1 - sad / (765 * n);
      if (score > bestScore) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  return { score: bestScore, absX: originX + bestDx, absY: originY + bestDy };
}

function searchRegionForBox(
  box: PixelBox,
  canvasW: number,
  canvasH: number,
  marginFrac = 0.4,
  minMargin = 80,
): { sx: number; sy: number; sw: number; sh: number } {
  const marginX = Math.max(minMargin, Math.round(box.w * marginFrac));
  const marginY = Math.max(minMargin, Math.round(box.h * marginFrac));
  const sx = Math.max(0, Math.round(box.x - marginX));
  const sy = Math.max(0, Math.round(box.y - marginY));
  const sw = Math.min(canvasW - sx, box.w + marginX * 2);
  const sh = Math.min(canvasH - sy, box.h + marginY * 2);
  return { sx, sy, sw, sh };
}

function pixelBoxToRegion(b: PixelBox): { sx: number; sy: number; sw: number; sh: number } {
  return { sx: b.x, sy: b.y, sw: b.w, sh: b.h };
}

function inflateBox(b: PixelBox, pad: number, canvasW: number, canvasH: number): PixelBox {
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  const w = Math.min(canvasW - x, b.w + 2 * pad);
  const h = Math.min(canvasH - y, b.h + 2 * pad);
  return { x, y, w, h };
}

function intersectRegions(
  a: { sx: number; sy: number; sw: number; sh: number },
  b: { sx: number; sy: number; sw: number; sh: number },
): { sx: number; sy: number; sw: number; sh: number } | null {
  const sx = Math.max(a.sx, b.sx);
  const sy = Math.max(a.sy, b.sy);
  const ex = Math.min(a.sx + a.sw, b.sx + b.sw);
  const ey = Math.min(a.sy + a.sh, b.sy + b.sh);
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 12 || sh < 12) return null;
  return { sx, sy, sw, sh };
}

/** Narrow where we search for the part: top band for cap/lid, bottom for base, else anchor only. */
function partPriorBox(label: string, macro: PixelBox): PixelBox | null {
  if (/\b(cap|lid|cover|top|mouth|spout|thread|seal|closure|ring)\b/i.test(label)) {
    const h = Math.max(24, Math.round(macro.h * TRACKING_PART_PRIOR_TOP_FRAC));
    return { x: macro.x, y: macro.y, w: macro.w, h };
  }
  if (/\b(base|bottom|foot|feet|underside)\b/i.test(label)) {
    const h = Math.max(24, Math.round(macro.h * 0.45));
    const y = macro.y + macro.h - h;
    return { x: macro.x, y, w: macro.w, h };
  }
  return null;
}

function refineTargetSearchRegion(
  targetBox: PixelBox,
  _macroBox: PixelBox,
  _label: string,
  canvasW: number,
  canvasH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  // Simple: just search around current target position
  return searchRegionForBox(targetBox, canvasW, canvasH, TRACKING_SEARCH_MARGIN_FRAC_TARGET, TRACKING_SEARCH_MIN_MARGIN_TARGET);
}

/** Wider ROI: motion-biased window ∪ anchor object (no top-band-only) so a detached cap can be found nearby. */
function recoveryTargetSearchRegion(
  macroBox: PixelBox,
  targetBox: PixelBox,
  velX: number,
  velY: number,
  W: number,
  H: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const tcx = targetBox.x + targetBox.w / 2;
  const tcy = targetBox.y + targetBox.h / 2;
  const cx = tcx + velX * 6;
  const cy = tcy + velY * 6;
  const half = Math.min(
    Math.max(targetBox.w, targetBox.h) * 2.5,
    Math.min(W, H) * TRACKING_RECOVERY_MAX_SPAN_FRAC * 0.5,
  );
  let x1 = Math.max(0, Math.round(cx - half));
  let y1 = Math.max(0, Math.round(cy - half));
  let x2 = Math.min(W, Math.round(cx + half));
  let y2 = Math.min(H, Math.round(cy + half));
  const pad = Math.max(12, Math.round(0.02 * Math.min(W, H)));
  const macroP = inflateBox(macroBox, pad, W, H);
  x1 = Math.min(x1, macroP.x);
  y1 = Math.min(y1, macroP.y);
  x2 = Math.max(x2, macroP.x + macroP.w);
  y2 = Math.max(y2, macroP.y + macroP.h);
  const maxSpan = Math.min(W, H) * TRACKING_RECOVERY_MAX_SPAN_FRAC;
  let mw = x2 - x1;
  let mh = y2 - y1;
  if (mw > maxSpan) {
    const mid = (x1 + x2) / 2;
    x1 = Math.max(0, Math.round(mid - maxSpan / 2));
    x2 = Math.min(W, Math.round(mid + maxSpan / 2));
    mw = x2 - x1;
  }
  if (mh > maxSpan) {
    const mid = (y1 + y2) / 2;
    y1 = Math.max(0, Math.round(mid - maxSpan / 2));
    y2 = Math.min(H, Math.round(mid + maxSpan / 2));
    mh = y2 - y1;
  }
  return { sx: x1, sy: y1, sw: Math.max(mw, 48), sh: Math.max(mh, 48) };
}

function patchStateFromScanResponse(
  state: TrackingState,
  result: ScanResponse,
  vw: number,
  vh: number,
  hCtx: CanvasRenderingContext2D,
): void {
  const ob = result.object_bounding_box;
  const tb = result.target_bounding_box;
  const px = Math.round(ob.x * vw);
  const py = Math.round(ob.y * vh);
  const pw = Math.max(8, Math.round(ob.width * vw));
  const ph = Math.max(8, Math.round(ob.height * vh));
  let tpx = Math.round(tb.x * vw);
  let tpy = Math.round(tb.y * vh);
  let tpw = Math.max(8, Math.round(tb.width * vw));
  let tph = Math.max(8, Math.round(tb.height * vh));
  const macroArea = pw * ph;
  const targetArea = tpw * tph;
  const looksCapLike = /\b(cap|lid|cover|top|mouth|spout|thread|seal|closure|ring)\b/i.test(
    state.label,
  );
  if (looksCapLike && targetArea >= TRACKING_OVERSIZED_TARGET_AREA_RATIO * macroArea) {
    tph = Math.max(16, Math.round(ph * TRACKING_FALLBACK_CAP_TEMPLATE_FRAC));
    tpx = px;
    tpy = py;
    tpw = pw;
  }
  state.macroBox = { x: px, y: py, w: pw, h: ph };
  state.targetBox = { x: tpx, y: tpy, w: tpw, h: tph };
  state.macroTemplate = hCtx.getImageData(px, py, pw, ph);
  state.targetTemplate = hCtx.getImageData(tpx, tpy, tpw, tph);
  // Also update the original templates when re-localizing
  state.originalMacroTemplate = hCtx.getImageData(px, py, pw, ph);
  state.originalTargetTemplate = hCtx.getImageData(tpx, tpy, tpw, tph);
  state.smoothedMacro = { ...state.macroBox };
  state.smoothedTarget = { ...state.targetBox };
  state.targetLowStreak = 0;
  state.recoveryGoodStreak = 0;
  state.recoveryMode = false;
  state.recoveryEnteredAt = null;
  state.velX = 0;
  state.velY = 0;
  state.lastCx = tpx + tpw / 2;
  state.lastCy = tpy + tph / 2;
  state.templateDriftCount = 0; // Reset drift counter on re-localization
  const oh = (result.overlay_hint ?? '').trim();
  state.overlayHint = oh.length > 0 ? oh.slice(0, 80) : state.label;
}

function truncateOverlayText(s: string, maxLen: number): string {
  const t = s.trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, Math.max(0, maxLen - 1))}…`;
}

function pathRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

export function useTracking(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  onTrackingLost: () => void,
  relocalize?: () => Promise<ScanResponse | null>,
) {
  const activeRef = useRef(false);
  const stateRef = useRef<TrackingState | null>(null);
  const rafRef = useRef<number | null>(null);
  const hiddenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackLoopRef = useRef<() => void>(() => {});
  const relocalizeInFlightRef = useRef(false);

  const getHiddenCanvas = () => {
    if (!hiddenCanvasRef.current) {
      hiddenCanvasRef.current = document.createElement('canvas');
    }
    return hiddenCanvasRef.current;
  };

  const drawBox = useCallback(
    (
      targetBox: PixelBox,
      label: string,
      macroBox: PixelBox | undefined,
      overlayHint: string,
      timeMs: number,
    ) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d')!;
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);

      if (macroBox) {
        ctx.strokeStyle = `rgba(255, 255, 255, 0.4)`;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.strokeRect(macroBox.x, macroBox.y, macroBox.w, macroBox.h);
        ctx.setLineDash([]);

        ctx.font = `600 10px Inter, sans-serif`;
        ctx.fillStyle = `rgba(255, 255, 255, 0.6)`;
        ctx.fillText('Anchor Object', macroBox.x + 4, macroBox.y - 4);
      }

      ctx.fillStyle = `${BOX_COLOR}${Math.round(BOX_FILL_ALPHA * 255).toString(16).padStart(2, '0')}`;
      ctx.fillRect(targetBox.x, targetBox.y, targetBox.w, targetBox.h);

      ctx.strokeStyle = BOX_COLOR;
      ctx.lineWidth = BOX_LINE_WIDTH;
      ctx.shadowColor = BOX_COLOR;
      ctx.shadowBlur = 8;
      ctx.strokeRect(targetBox.x, targetBox.y, targetBox.w, targetBox.h);
      ctx.shadowBlur = 0;

      const hintRaw = (overlayHint || label).trim();
      const hint = truncateOverlayText(hintRaw, 44);
      const floatY = Math.sin(timeMs * 0.003) * 6;
      const pulse = 0.55 + 0.35 * Math.sin(timeMs * 0.006);

      let fontSize = 15;
      ctx.font = `600 ${fontSize}px Inter, sans-serif`;
      let tw = ctx.measureText(hint).width;
      const maxBubbleW = Math.min(cw - 24, 340);
      while (tw > maxBubbleW - 28 && fontSize > 11) {
        fontSize -= 1;
        ctx.font = `600 ${fontSize}px Inter, sans-serif`;
        tw = ctx.measureText(hint).width;
      }

      const padX = 16;
      const padY = 11;
      const bubbleW = Math.min(Math.ceil(tw + padX * 2), maxBubbleW);
      const bubbleH = Math.ceil(fontSize + padY * 2);
      const tcx = targetBox.x + targetBox.w / 2;
      let bx = tcx - bubbleW / 2;
      bx = Math.max(10, Math.min(cw - bubbleW - 10, bx));
      let by = targetBox.y - bubbleH - 18 + floatY;
      const placeBelow = by < 12;
      if (placeBelow) {
        by = targetBox.y + targetBox.h + 14 + floatY;
      }

      const bubbleCx = bx + bubbleW / 2;
      let lineStartY: number;
      let lineEndY: number;
      if (placeBelow) {
        lineStartY = by;
        lineEndY = targetBox.y + targetBox.h;
      } else {
        lineStartY = by + bubbleH;
        lineEndY = targetBox.y;
      }

      ctx.strokeStyle = `rgba(0, 245, 212, ${0.35 + 0.4 * pulse})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(bubbleCx, lineStartY);
      ctx.lineTo(tcx, lineEndY);
      ctx.stroke();

      ctx.save();
      ctx.shadowColor = `rgba(0, 245, 212, ${0.25 + 0.35 * pulse})`;
      ctx.shadowBlur = 14 + 10 * pulse;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.92)';
      pathRoundRect(ctx, bx, by, bubbleW, bubbleH, 12);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(0, 245, 212, ${0.55 + 0.25 * pulse})`;
      ctx.lineWidth = 2;
      pathRoundRect(ctx, bx, by, bubbleW, bubbleH, 12);
      ctx.stroke();
      ctx.restore();

      ctx.font = `600 ${fontSize}px Inter, sans-serif`;
      ctx.fillStyle = BOX_COLOR;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hint, bx + bubbleW / 2, by + bubbleH / 2);

      const padding = 6;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.font = `600 11px Inter, sans-serif`;
      ctx.fillStyle = `rgba(0, 245, 212, 0.75)`;
      ctx.fillText(label, targetBox.x + padding, targetBox.y + targetBox.h - padding);
    },
    [canvasRef],
  );

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
  }, [canvasRef]);

  const stopInternal = useCallback(() => {
    activeRef.current = false;
    stateRef.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    clearCanvas();
  }, [clearCanvas]);

  const trackLoop = useCallback(() => {
    if (!activeRef.current || !stateRef.current) return;

    const now = performance.now();
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const state = stateRef.current;

    const scheduleNext = () => {
      rafRef.current = requestAnimationFrame(() => trackLoopRef.current());
    };

    if (!video || !canvas || video.readyState < 2) {
      scheduleNext();
      return;
    }

    // Only resize if dimensions changed
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }

    const hidden = getHiddenCanvas();
    if (hidden.width !== vw || hidden.height !== vh) {
      hidden.width = vw;
      hidden.height = vh;
    }
    const hCtx = hidden.getContext('2d')!;
    hCtx.drawImage(video, 0, 0, vw, vh);

    const cW = vw;
    const cH = vh;

    // --- MACRO TRACKING ---
    const macroSr = searchRegionForBox(
      state.macroBox,
      cW,
      cH,
      TRACKING_SEARCH_MARGIN_FRAC_MACRO,
      TRACKING_SEARCH_MIN_MARGIN_MACRO,
    );
    const macroPatch = safeGetImageData(hCtx, macroSr.sx, macroSr.sy, macroSr.sw, macroSr.sh, cW, cH);

    let macroScore = 0;
    if (macroPatch) {
      const macroMatch = findBestMatch(
        state.macroTemplate,
        macroPatch,
        macroSr.sw,
        macroSr.sh,
        macroSr.sx,
        macroSr.sy,
        state.macroBox.x,
        state.macroBox.y,
      );
      macroScore = macroMatch.score;
      if (macroScore >= TRACKING_ACCEPT_SCORE) {
        // Clamp the new position to valid bounds
        const newMacro = clampBox(
          { x: macroMatch.absX, y: macroMatch.absY, w: state.macroBox.w, h: state.macroBox.h },
          cW, cH
        );
        state.macroBox.x = newMacro.x;
        state.macroBox.y = newMacro.y;
      } else {
        macroScore = Math.min(macroScore, TRACKING_LOW_SCORE_THRESHOLD - 1e-3);
      }
    }

    // --- TARGET TRACKING ---
    const targetSr = state.recoveryMode
      ? recoveryTargetSearchRegion(state.macroBox, state.targetBox, state.velX, state.velY, cW, cH)
      : refineTargetSearchRegion(state.targetBox, state.macroBox, state.label, cW, cH);
    const targetPatch = safeGetImageData(hCtx, targetSr.sx, targetSr.sy, targetSr.sw, targetSr.sh, cW, cH);

    const acceptTh = state.recoveryMode ? TRACKING_RECOVERY_ACCEPT_SCORE : TRACKING_ACCEPT_SCORE;
    let targetScore = 0;

    if (targetPatch) {
      const targetMatch = findBestMatch(
        state.targetTemplate,
        targetPatch,
        targetSr.sw,
        targetSr.sh,
        targetSr.sx,
        targetSr.sy,
        state.targetBox.x,
        state.targetBox.y,
      );
      const rawTargetScore = targetMatch.score;
      targetScore = rawTargetScore;

      if (rawTargetScore >= acceptTh) {
        const newTarget = clampBox(
          { x: targetMatch.absX, y: targetMatch.absY, w: state.targetBox.w, h: state.targetBox.h },
          cW, cH
        );
        state.targetBox.x = newTarget.x;
        state.targetBox.y = newTarget.y;
        state.targetLowStreak = 0;

        if (state.recoveryMode) {
          state.recoveryGoodStreak += 1;
          if (state.recoveryGoodStreak >= TRACKING_RECOVERY_EXIT_STREAK) {
            state.recoveryMode = false;
            state.recoveryEnteredAt = null;
            state.recoveryGoodStreak = 0;
            state.relocalizeFailures = 0; // Reset on successful recovery
          }
        }
      } else {
        targetScore = Math.min(rawTargetScore, TRACKING_LOW_SCORE_THRESHOLD - 1e-3);
        state.recoveryGoodStreak = 0;
        state.targetLowStreak += 1;
        if (!state.recoveryMode && state.targetLowStreak >= TRACKING_RECOVERY_ENTER_STREAK) {
          state.recoveryMode = true;
          state.recoveryEnteredAt = now;
          state.targetLowStreak = 0;
        }
      }
    }

    // --- SMOOTHING (fast, simple EMA) ---
    const alpha = TRACKING_EMA_ALPHA;
    const keep = 1 - alpha;
    const mb = state.smoothedMacro;
    const tb = state.smoothedTarget;
    mb.x = mb.x * keep + state.macroBox.x * alpha;
    mb.y = mb.y * keep + state.macroBox.y * alpha;
    mb.w = mb.w * keep + state.macroBox.w * alpha;
    mb.h = mb.h * keep + state.macroBox.h * alpha;
    tb.x = tb.x * keep + state.targetBox.x * alpha;
    tb.y = tb.y * keep + state.targetBox.y * alpha;
    tb.w = tb.w * keep + state.targetBox.w * alpha;
    tb.h = tb.h * keep + state.targetBox.h * alpha;

    // --- VELOCITY ---
    const tcx = state.targetBox.x + state.targetBox.w / 2;
    const tcy = state.targetBox.y + state.targetBox.h / 2;
    state.velX = state.velX * 0.85 + (tcx - state.lastCx) * 0.15;
    state.velY = state.velY * 0.85 + (tcy - state.lastCy) * 0.15;
    state.lastCx = tcx;
    state.lastCy = tcy;

    // --- TRACKING LOSS HANDLING ---
    const jointScore = Math.min(macroScore, targetScore);
    const lossBudget =
      state.recoveryMode || relocalizeInFlightRef.current
        ? TRACKING_LOSS_TIMEOUT_MS * 1.65
        : TRACKING_LOSS_TIMEOUT_MS;

    if (relocalizeInFlightRef.current) {
      state.failureStart = null;
    } else if (jointScore < TRACKING_LOW_SCORE_THRESHOLD) {
      if (!state.failureStart) state.failureStart = now;
      if (now - state.failureStart > lossBudget) {
        stopInternal();
        onTrackingLost();
        return;
      }
    } else {
      state.failureStart = null;
    }

    // --- RELOCALIZATION ---
    const shouldRelocalize =
      relocalize &&
      state.recoveryMode &&
      state.recoveryEnteredAt != null &&
      now - state.recoveryEnteredAt > TRACKING_RELOCALIZE_AFTER_MS &&
      (state.lastRelocalizeAt === 0 || now - state.lastRelocalizeAt > TRACKING_RELOCALIZE_COOLDOWN_MS) &&
      !relocalizeInFlightRef.current &&
      state.relocalizeFailures < TRACKING_MAX_RELOCALIZE_FAILURES;

    if (shouldRelocalize) {
      relocalizeInFlightRef.current = true;
      relocalize()
        .then((result) => {
          relocalizeInFlightRef.current = false;
          const s = stateRef.current;
          if (s) s.lastRelocalizeAt = performance.now();

          if (!result || !s || !activeRef.current) {
            // Count as failure if no result
            if (s) s.relocalizeFailures++;
            return;
          }

          const vid = videoRef.current;
          if (!vid) return;

          const vw = vid.videoWidth || cW;
          const vh = vid.videoHeight || cH;
          const hiddenCanvas = getHiddenCanvas();
          if (hiddenCanvas.width !== vw || hiddenCanvas.height !== vh) {
            hiddenCanvas.width = vw;
            hiddenCanvas.height = vh;
          }
          const ctx = hiddenCanvas.getContext('2d')!;
          ctx.drawImage(vid, 0, 0, vw, vh);
          patchStateFromScanResponse(s, result, vw, vh, ctx);
          s.relocalizeFailures = 0; // Reset on success
          s.templateDriftCount = 0; // Reset drift count after re-localization
        })
        .catch(() => {
          relocalizeInFlightRef.current = false;
          const s = stateRef.current;
          if (s) {
            s.lastRelocalizeAt = performance.now();
            s.relocalizeFailures++;
          }
        });
    }

    drawBox(tb, state.label, mb, state.overlayHint, now);
    scheduleNext();
  }, [videoRef, canvasRef, drawBox, onTrackingLost, stopInternal, relocalize]);

  useLayoutEffect(() => {
    trackLoopRef.current = trackLoop;
  }, [trackLoop]);

  const start = useCallback(
    (
      object_bbox: BoundingBox,
      target_bbox: BoundingBox,
      label: string,
      video: HTMLVideoElement,
      canvas: HTMLCanvasElement,
      overlayHint?: string,
    ) => {
      const vw = video.videoWidth || canvas.width;
      const vh = video.videoHeight || canvas.height;
      canvas.width = vw;
      canvas.height = vh;

      const px = Math.round(object_bbox.x * vw);
      const py = Math.round(object_bbox.y * vh);
      const pw = Math.max(8, Math.round(object_bbox.width * vw));
      const ph = Math.max(8, Math.round(object_bbox.height * vh));

      let tpx = Math.round(target_bbox.x * vw);
      let tpy = Math.round(target_bbox.y * vh);
      let tpw = Math.max(8, Math.round(target_bbox.width * vw));
      let tph = Math.max(8, Math.round(target_bbox.height * vh));

      const hidden = getHiddenCanvas();
      hidden.width = vw;
      hidden.height = vh;
      const hCtx = hidden.getContext('2d')!;
      hCtx.drawImage(video, 0, 0, vw, vh);

      const macroArea = pw * ph;
      const targetArea = tpw * tph;
      const looksCapLike = /\b(cap|lid|cover|top|mouth|spout|thread|seal|closure|ring)\b/i.test(
        label,
      );
      if (looksCapLike && targetArea >= TRACKING_OVERSIZED_TARGET_AREA_RATIO * macroArea) {
        tph = Math.max(16, Math.round(ph * TRACKING_FALLBACK_CAP_TEMPLATE_FRAC));
        tpx = px;
        tpy = py;
        tpw = pw;
      }

      const macroTemplate = hCtx.getImageData(px, py, pw, ph);
      const targetTemplate = hCtx.getImageData(tpx, tpy, tpw, tph);

      // Create pristine copies for potential template reset
      const originalMacroTemplate = hCtx.getImageData(px, py, pw, ph);
      const originalTargetTemplate = hCtx.getImageData(tpx, tpy, tpw, tph);

      const oh = (overlayHint ?? '').trim();
      const hintForUi = oh.length > 0 ? oh.slice(0, 80) : label;

      const now = performance.now();
      stateRef.current = {
        macroBox: { x: px, y: py, w: pw, h: ph },
        macroTemplate,
        originalMacroTemplate,
        targetBox: { x: tpx, y: tpy, w: tpw, h: tph },
        targetTemplate,
        originalTargetTemplate,
        label,
        overlayHint: hintForUi,
        failureStart: null,
        smoothedMacro: { x: px, y: py, w: pw, h: ph },
        smoothedTarget: { x: tpx, y: tpy, w: tpw, h: tph },
        targetLowStreak: 0,
        recoveryGoodStreak: 0,
        recoveryMode: false,
        recoveryEnteredAt: null,
        velX: 0,
        velY: 0,
        lastCx: tpx + tpw / 2,
        lastCy: tpy + tph / 2,
        lastRelocalizeAt: 0,
        lastFrameTime: now,
        lastVideoTime: 0,
        relocalizeFailures: 0,
        templateDriftCount: 0,
      };

      activeRef.current = true;
      rafRef.current = requestAnimationFrame(() => trackLoopRef.current());
    },
    [],
  );

  const stop = useCallback(() => {
    stopInternal();
  }, [stopInternal]);

  useEffect(
    () => () => {
      stopInternal();
    },
    [stopInternal],
  );

  return { start, stop };
}
