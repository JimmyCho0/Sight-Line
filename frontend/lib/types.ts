export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScanResponse {
  object_type: string;
  target_part: string;
  intent: string;
  audio_response: string;
  /** Short imperative label for AR overlay (e.g. "Twist to open"). */
  overlay_hint?: string;
  object_bounding_box: BoundingBox;
  target_bounding_box: BoundingBox;
  confidence: number;
  safety_flag: 'safe' | 'caution' | 'unsafe';
  error: string | null;
}

export interface LearnMemoryPayload {
  question: string;
  object_type: string;
  target_part: string;
  intent: string;
  overlay_hint: string;
  audio_response: string;
  /** Baseline frame from the initial scan. */
  image?: string;
  /** Frame when the task was marked complete. */
  image_completion?: string;
  /** Time-ordered JPEGs captured during tracking (~every 5s). */
  progress_snapshots?: string[];
}

export interface LearnMemoryResponse {
  id: string;
  memories_total: number;
  stored: boolean;
  curator_note?: string | null;
}

export interface MemoryRecord {
  id: string;
  created_at: number;
  question: string;
  object_type: string;
  target_part: string;
  intent: string;
  overlay_hint: string;
  audio_response: string;
  has_image: boolean;
  /** Why the original hint was wrong — fed to the model on future scans. */
  correction_note?: string;
  /** Model-compressed summary from your captioned photos + note (used on Scan, not raw images). */
  correction_digest?: string;
}

export interface CorrectionEntryPayload {
  image: string;
  caption: string;
}

export interface MemoryListResponse {
  memories: MemoryRecord[];
}

export interface CompletionResponse {
  task_complete: boolean;
  completion_message: string;
  confidence: number;
  error: string | null;
}

export type AppState =
  | 'IDLE'
  | 'ANALYZING'
  | 'TRACKING'
  | 'CHECKING'
  | 'COMPLETE'
  | 'ERROR';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  timestamp: number;
}
