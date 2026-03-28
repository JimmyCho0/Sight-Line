// Confidence thresholds
export const HIGH_CONFIDENCE = 0.6;
export const LOW_CONFIDENCE = 0.3;
/** Minimum model confidence to treat task-completion as definitive. */
export const COMPLETION_MIN_CONFIDENCE = 0.45;

// Tracking
export const TRACKING_LOSS_TIMEOUT_MS = 1200;
export const TRACKING_LOW_SCORE_THRESHOLD = 0.45;
/** Minimum match score to move the box; below this we keep last frame (reduces jumps to body/background). */
export const TRACKING_ACCEPT_SCORE = 0.5;
/** Only blend template drift when match is confident (occlusion often lowers score). */
export const TRACKING_DRIFT_MIN_SCORE = 0.55;
/** Search ROI: macro object (whole item) — slightly larger. */
export const TRACKING_SEARCH_MARGIN_FRAC_MACRO = 0.3;
export const TRACKING_SEARCH_MIN_MARGIN_MACRO = 56;
/** Search ROI: target part — tighter so the matcher cannot wander across the frame. */
export const TRACKING_SEARCH_MARGIN_FRAC_TARGET = 0.22;
export const TRACKING_SEARCH_MIN_MARGIN_TARGET = 40;
/** When label suggests cap/lid, limit target search to top fraction of the anchor box. */
export const TRACKING_PART_PRIOR_TOP_FRAC = 0.48;
/** If scan returns target almost as large as object, re-init cap template from top of macro (client fallback). */
export const TRACKING_OVERSIZED_TARGET_AREA_RATIO = 0.72;
export const TRACKING_FALLBACK_CAP_TEMPLATE_FRAC = 0.38;
/** Frames below accept score before widening search (detached part). */
export const TRACKING_RECOVERY_ENTER_STREAK = 10;
/** Good frames to exit recovery mode. */
export const TRACKING_RECOVERY_EXIT_STREAK = 2;
/** Slightly stricter match threshold while in recovery (reduce false locks). */
export const TRACKING_RECOVERY_ACCEPT_SCORE = 0.52;
/** Min time in recovery before silent vision re-localize may run. */
export const TRACKING_RELOCALIZE_AFTER_MS = 2200;
/** Cooldown between re-localize API calls. */
export const TRACKING_RELOCALIZE_COOLDOWN_MS = 4500;

/** Auto task-completion check interval while tracking. */
export const AUTO_COMPLETE_CHECK_INTERVAL_MS = 10_000;
/** While tracking, capture occasional frames for the memory curator (not every completion tick). */
export const PROGRESS_SNAPSHOT_INTERVAL_MS = 5_000;
export const MAX_PROGRESS_SNAPSHOTS = 8;
/** User correction photos per memory (Memory graph edit). */
export const MAX_CORRECTION_IMAGES = 8;
/** Max fraction of min(frame w,h) for recovery search span from motion prior. */
export const TRACKING_RECOVERY_MAX_SPAN_FRAC = 0.52;

// Frame capture
export const CAPTURE_WIDTH = 640;
export const CAPTURE_HEIGHT = 480;
export const JPEG_QUALITY = 0.82;

// API
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';
export const API_KEY = process.env.NEXT_PUBLIC_API_KEY ?? '';
/** Transient errors: attempts including first try (e.g. 4 = up to 3 retries). */
export const API_MAX_ATTEMPTS = 4;
export const API_RETRY_BASE_MS = 450;
export const API_RETRY_MAX_DELAY_MS = 8000;

// Bounding box style
export const BOX_COLOR = '#00f5d4';
export const BOX_LINE_WIDTH = 2.5;
export const BOX_FILL_ALPHA = 0.08;
