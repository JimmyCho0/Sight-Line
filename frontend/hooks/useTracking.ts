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
  TRACKING_DRIFT_MIN_SCORE,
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

interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TrackingState {
  macroBox: PixelBox;
  macroTemplate: ImageData;
  targetBox: PixelBox;
  targetTemplate: ImageData;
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
}

function computeMatchSteps(tw: number, th: number): { step: number; tStep: number } {
  const area = tw * th;
  if (area < 5500) return { step: 1, tStep: 1 };
  const tStep = area > 50000 ? 8 : area > 15000 ? 4 : 2;
  const step = area > 50000 ? 6 : area > 15000 ? 4 : 2;
  return { step, tStep };
}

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
  let bestX = fallbackX;
  let bestY = fallbackY;

  for (let dy = 0; dy <= patchH - th; dy += step) {
    for (let dx = 0; dx <= patchW - tw; dx += step) {
      let sad = 0;
      let pixelsChecked = 0;

      for (let ty = 0; ty < th; ty += tStep) {
        for (let tx = 0; tx < tw; tx += tStep) {
          const i1 = (ty * tw + tx) * 4;
          const i2 = ((dy + ty) * patchW + (dx + tx)) * 4;
          sad +=
            Math.abs(d1[i1] - d2[i2]) +
            Math.abs(d1[i1 + 1] - d2[i2 + 1]) +
            Math.abs(d1[i1 + 2] - d2[i2 + 2]);
          pixelsChecked++;
        }
      }

      const score = 1 - sad / (255 * 3 * pixelsChecked);
      if (score > bestScore) {
        bestScore = score;
        bestX = originX + dx;
        bestY = originY + dy;
      }
    }
  }

  return { score: bestScore, absX: bestX, absY: bestY };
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
  macroBox: PixelBox,
  label: string,
  canvasW: number,
  canvasH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const pad = Math.max(10, Math.round(0.02 * Math.min(canvasW, canvasH)));
  const targetSr = searchRegionForBox(
    targetBox,
    canvasW,
    canvasH,
    TRACKING_SEARCH_MARGIN_FRAC_TARGET,
    TRACKING_SEARCH_MIN_MARGIN_TARGET,
  );
  const macroInflated = inflateBox(macroBox, pad, canvasW, canvasH);
  let merged = intersectRegions(targetSr, pixelBoxToRegion(macroInflated));
  if (!merged) {
    merged = pixelBoxToRegion(macroInflated);
  }
  const prior = partPriorBox(label, macroBox);
  if (prior) {
    const priorSr = searchRegionForBox(prior, canvasW, canvasH, 0.12, 14);
    const withPrior = intersectRegions(merged, priorSr);
    if (withPrior) merged = withPrior;
  }
  return merged;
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

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const state = stateRef.current;

    if (!video || !canvas || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(() => trackLoopRef.current());
      return;
    }

    const cw = canvas.width;
    const ch = canvas.height;

    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth || cw;
      canvas.height = video.videoHeight || ch;
    }

    const hidden = getHiddenCanvas();
    hidden.width = canvas.width;
    hidden.height = canvas.height;
    const hCtx = hidden.getContext('2d')!;
    hCtx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const W = canvas.width;
    const H = canvas.height;

    const macroSr = searchRegionForBox(
      state.macroBox,
      W,
      H,
      TRACKING_SEARCH_MARGIN_FRAC_MACRO,
      TRACKING_SEARCH_MIN_MARGIN_MACRO,
    );
    const macroPatch = hCtx.getImageData(macroSr.sx, macroSr.sy, macroSr.sw, macroSr.sh);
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
    let macroScore = macroMatch.score;
    if (macroScore >= TRACKING_ACCEPT_SCORE) {
      state.macroBox.x = macroMatch.absX;
      state.macroBox.y = macroMatch.absY;
    } else {
      macroScore = Math.min(macroScore, TRACKING_LOW_SCORE_THRESHOLD - 1e-3);
    }

    if (macroScore > TRACKING_DRIFT_MIN_SCORE) {
      const nd = hCtx.getImageData(
        state.macroBox.x,
        state.macroBox.y,
        state.macroTemplate.width,
        state.macroTemplate.height,
      ).data;
      const d1 = state.macroTemplate.data;
      for (let i = 0; i < d1.length; i++) {
        d1[i] = Math.round(d1[i] * 0.9 + nd[i] * 0.1);
      }
    }

    const targetSr = state.recoveryMode
      ? recoveryTargetSearchRegion(state.macroBox, state.targetBox, state.velX, state.velY, W, H)
      : refineTargetSearchRegion(state.targetBox, state.macroBox, state.label, W, H);
    const targetPatch = hCtx.getImageData(targetSr.sx, targetSr.sy, targetSr.sw, targetSr.sh);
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
    const acceptTh = state.recoveryMode ? TRACKING_RECOVERY_ACCEPT_SCORE : TRACKING_ACCEPT_SCORE;
    let targetScore = rawTargetScore;
    if (rawTargetScore >= acceptTh) {
      state.targetBox.x = targetMatch.absX;
      state.targetBox.y = targetMatch.absY;
      targetScore = rawTargetScore;
      state.targetLowStreak = 0;
      if (state.recoveryMode) {
        state.recoveryGoodStreak += 1;
        if (state.recoveryGoodStreak >= TRACKING_RECOVERY_EXIT_STREAK) {
          state.recoveryMode = false;
          state.recoveryEnteredAt = null;
          state.recoveryGoodStreak = 0;
        }
      }
    } else {
      targetScore = Math.min(rawTargetScore, TRACKING_LOW_SCORE_THRESHOLD - 1e-3);
      state.recoveryGoodStreak = 0;
      state.targetLowStreak += 1;
      if (!state.recoveryMode && state.targetLowStreak >= TRACKING_RECOVERY_ENTER_STREAK) {
        state.recoveryMode = true;
        state.recoveryEnteredAt = performance.now();
        state.targetLowStreak = 0;
      }
    }

    if (targetScore > TRACKING_DRIFT_MIN_SCORE) {
      const nd = hCtx.getImageData(
        state.targetBox.x,
        state.targetBox.y,
        state.targetTemplate.width,
        state.targetTemplate.height,
      ).data;
      const d1 = state.targetTemplate.data;
      for (let i = 0; i < d1.length; i++) {
        d1[i] = Math.round(d1[i] * 0.9 + nd[i] * 0.1);
      }
    }

    const emaAlpha = 0.25;
    const mb = state.smoothedMacro;
    const tb = state.smoothedTarget;
    mb.x = mb.x * (1 - emaAlpha) + state.macroBox.x * emaAlpha;
    mb.y = mb.y * (1 - emaAlpha) + state.macroBox.y * emaAlpha;
    mb.w = mb.w * (1 - emaAlpha) + state.macroBox.w * emaAlpha;
    mb.h = mb.h * (1 - emaAlpha) + state.macroBox.h * emaAlpha;
    tb.x = tb.x * (1 - emaAlpha) + state.targetBox.x * emaAlpha;
    tb.y = tb.y * (1 - emaAlpha) + state.targetBox.y * emaAlpha;
    tb.w = tb.w * (1 - emaAlpha) + state.targetBox.w * emaAlpha;
    tb.h = tb.h * (1 - emaAlpha) + state.targetBox.h * emaAlpha;

    const tcx = state.targetBox.x + state.targetBox.w / 2;
    const tcy = state.targetBox.y + state.targetBox.h / 2;
    state.velX = state.velX * 0.85 + (tcx - state.lastCx) * 0.15;
    state.velY = state.velY * 0.85 + (tcy - state.lastCy) * 0.15;
    state.lastCx = tcx;
    state.lastCy = tcy;

    const jointScore = Math.min(macroScore, targetScore);
    const lossBudget =
      state.recoveryMode || relocalizeInFlightRef.current
        ? TRACKING_LOSS_TIMEOUT_MS * 1.65
        : TRACKING_LOSS_TIMEOUT_MS;
    if (relocalizeInFlightRef.current) {
      state.failureStart = null;
    } else if (jointScore < TRACKING_LOW_SCORE_THRESHOLD) {
      if (!state.failureStart) state.failureStart = performance.now();
      if (performance.now() - state.failureStart > lossBudget) {
        stopInternal();
        onTrackingLost();
        return;
      }
    } else {
      state.failureStart = null;
    }

    if (
      relocalize &&
      state.recoveryMode &&
      state.recoveryEnteredAt != null &&
      performance.now() - state.recoveryEnteredAt > TRACKING_RELOCALIZE_AFTER_MS &&
      (state.lastRelocalizeAt === 0 ||
        performance.now() - state.lastRelocalizeAt > TRACKING_RELOCALIZE_COOLDOWN_MS) &&
      !relocalizeInFlightRef.current
    ) {
      relocalizeInFlightRef.current = true;
      relocalize()
        .then((result) => {
          relocalizeInFlightRef.current = false;
          const s = stateRef.current;
          if (s) s.lastRelocalizeAt = performance.now();
          if (!result || !s || !activeRef.current) return;
          const vid = videoRef.current;
          if (!vid) return;
          const vw = vid.videoWidth || W;
          const vh = vid.videoHeight || H;
          const hidden = getHiddenCanvas();
          hidden.width = vw;
          hidden.height = vh;
          const ctx = hidden.getContext('2d')!;
          ctx.drawImage(vid, 0, 0, vw, vh);
          patchStateFromScanResponse(s, result, vw, vh, ctx);
        })
        .catch(() => {
          relocalizeInFlightRef.current = false;
          const s = stateRef.current;
          if (s) s.lastRelocalizeAt = performance.now();
        });
    }

    drawBox(tb, state.label, mb, state.overlayHint, performance.now());
    rafRef.current = requestAnimationFrame(() => trackLoopRef.current());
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

      const oh = (overlayHint ?? '').trim();
      const hintForUi = oh.length > 0 ? oh.slice(0, 80) : label;

      stateRef.current = {
        macroBox: { x: px, y: py, w: pw, h: ph },
        macroTemplate,
        targetBox: { x: tpx, y: tpy, w: tpw, h: tph },
        targetTemplate,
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
