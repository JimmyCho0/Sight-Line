'use client';

import Link from 'next/link';
import { useRef, useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { AppState, ChatMessage, ScanResponse } from '@/lib/types';
import {
  COMPLETION_MIN_CONFIDENCE,
  AUTO_COMPLETE_CHECK_INTERVAL_MS,
  PROGRESS_SNAPSHOT_INTERVAL_MS,
  MAX_PROGRESS_SNAPSHOTS,
} from '@/lib/constants';
import { useScanController } from '@/hooks/useScanController';
import { useSpeechOutput } from '@/hooks/useSpeechOutput';
import { useSpeechInput } from '@/hooks/useSpeechInput';
import { useFrameCapture } from '@/hooks/useFrameCapture';
import { useCamera } from '@/hooks/useCamera';
import { useTracking } from '@/hooks/useTracking';

/* ── helpers ── */
function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function buildTaskContext(question: string, res: ScanResponse): string {
  return `question: ${question}\nobject_type: ${res.object_type}\ntarget_part: ${res.target_part}\nintent: ${res.intent}\noverlay_hint: ${res.overlay_hint ?? ''}\naudio_response: ${res.audio_response}`;
}

/* ── StatusPill component ── */
function StatusPill({ state }: { state: AppState }) {
  const cfg: Record<AppState, { label: string; cls: string; pulse: boolean }> = {
    IDLE: { label: 'Ready', cls: '', pulse: false },
    ANALYZING: { label: 'Analyzing…', cls: 'analyzing', pulse: true },
    TRACKING: { label: 'Tracking', cls: 'tracking', pulse: true },
    CHECKING: { label: 'Checking…', cls: 'checking', pulse: true },
    COMPLETE: { label: 'Complete', cls: 'complete', pulse: false },
    ERROR: { label: 'Error', cls: 'error', pulse: false },
  };
  const c = cfg[state];
  return (
    <div className={`status-pill ${c.cls}`}>
      <span className={`status-dot${c.pulse ? ' pulse' : ''}`} />
      {c.label}
    </div>
  );
}

/* ── Main scan page ── */
export default function ScanPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [question, setQuestion] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const lastQuestionRef = useRef('');
  const baselineFrameRef = useRef<string | null>(null);
  const progressSnapshotsRef = useRef<string[]>([]);
  const checkBusyRef = useRef(false);
  const runProgressCheckRef = useRef<(quiet: boolean) => Promise<void>>(async () => {});

  const { appState, messages, lastResponse, scan, checkProgress, relocalize, onTrackingLost } =
    useScanController();
  const { speak, stopSpeaking } = useSpeechOutput();
  const { captureFrame } = useFrameCapture(videoRef);

  const relocalizeWhileTracking = useCallback(async (): Promise<ScanResponse | null> => {
    const q = lastQuestionRef.current.trim();
    if (!q) return null;
    try {
      const frame = captureFrame();
      return await relocalize(frame, q);
    } catch {
      return null;
    }
  }, [captureFrame, relocalize]);

  const tracker = useTracking(videoRef, canvasRef, onTrackingLost, relocalizeWhileTracking);
  useCamera(videoRef, setCameraError);

  // Auto-scroll chat
  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const runProgressCheck = useCallback(
    async (quiet: boolean) => {
      if (appState !== 'TRACKING' || !lastResponse || checkBusyRef.current) return;
      checkBusyRef.current = true;
      try {
        let frame: string;
        try { frame = captureFrame(); } catch { return; }
        const ctx = buildTaskContext(lastQuestionRef.current, lastResponse);
        const result = await checkProgress(frame, ctx, baselineFrameRef.current, {
          quiet,
          progressSnapshots: [...progressSnapshotsRef.current],
        });
        if (result?.completion_message) {
          if (!quiet) {
            speak(result.completion_message);
          } else if (result.task_complete && result.confidence >= COMPLETION_MIN_CONFIDENCE) {
            speak(result.completion_message);
          }
        }
        if (result?.task_complete && result.confidence >= COMPLETION_MIN_CONFIDENCE) {
          tracker.stop();
        }
      } finally {
        checkBusyRef.current = false;
      }
    },
    [appState, lastResponse, captureFrame, checkProgress, speak, tracker],
  );

  useLayoutEffect(() => {
    runProgressCheckRef.current = runProgressCheck;
  }, [runProgressCheck]);

  useEffect(() => {
    if (appState !== 'TRACKING' || !lastResponse || !baselineFrameRef.current) return;
    const id = window.setInterval(() => {
      void runProgressCheckRef.current(true);
    }, AUTO_COMPLETE_CHECK_INTERVAL_MS);
    return () => clearInterval(id);
  }, [appState, lastResponse]);

  useEffect(() => {
    if (appState !== 'TRACKING' || !lastResponse) return;
    progressSnapshotsRef.current = [];
    const id = window.setInterval(() => {
      try {
        const f = captureFrame();
        progressSnapshotsRef.current = [...progressSnapshotsRef.current, f].slice(-MAX_PROGRESS_SNAPSHOTS);
      } catch { /* ignore frame errors */ }
    }, PROGRESS_SNAPSHOT_INTERVAL_MS);
    return () => clearInterval(id);
  }, [appState, lastResponse, captureFrame]);

  const handleCheckProgress = useCallback(() => {
    void runProgressCheck(false);
  }, [runProgressCheck]);

  const handleScan = useCallback(async () => {
    if (!question.trim() || appState === 'ANALYZING' || appState === 'CHECKING') return;
    stopSpeaking();
    tracker.stop();

    let frame: string;
    try { frame = captureFrame(); } catch { return; }

    const q = question.trim();
    const result = await scan(frame, q);
    if (!result) return;

    lastQuestionRef.current = q;
    baselineFrameRef.current = frame;
    progressSnapshotsRef.current = [];
    speak(result.audio_response);

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas) {
      tracker.start(result.object_bounding_box, result.target_bounding_box, result.target_part, video, canvas, result.overlay_hint);
    }
    setQuestion('');
  }, [question, appState, captureFrame, scan, speak, stopSpeaking, tracker]);

  const { startListening, stopListening } = useSpeechInput((transcript) => {
    setQuestion(transcript);
    setListening(false);
  });

  const toggleMic = () => {
    if (listening) { stopListening(); setListening(false); }
    else { startListening(); setListening(true); }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleScan(); }
  };

  return (
    <main className="app-shell">
      {/* ── Camera pane ── */}
      <div className="camera-pane">
        {cameraError ? (
          <div className="camera-error">
            <span className="camera-error-icon">📷</span>
            <p>{cameraError}</p>
          </div>
        ) : (
          <>
            <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
            <canvas ref={canvasRef} className="camera-canvas" />
          </>
        )}

        <StatusPill state={appState} />

        <div className="scan-btn-wrap">
          <div className="camera-actions">
            <button
              id="scan-button"
              className="scan-btn"
              onClick={handleScan}
              disabled={appState === 'ANALYZING' || appState === 'CHECKING' || !question.trim()}
            >
              {appState === 'ANALYZING' ? (
                <><span className="spinner" /> Analyzing</>
              ) : (
                <><span className="scan-icon">◎</span> Scan</>
              )}
            </button>
            {appState === 'TRACKING' && (
              <button
                type="button"
                className="check-progress-btn"
                onClick={handleCheckProgress}
                disabled={!lastResponse}
                title="Compare current view to your scan snapshot"
              >
                Check progress
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Chat panel ── */}
      <aside className="chat-panel">
        <div className="chat-header">
          <span className="chat-logo">◎</span>
          <div className="chat-header-text">
            <div className="chat-title">Sight-Line</div>
            <div className="chat-subtitle">Learns from completed tasks</div>
          </div>
          <Link href="/memory" className="memory-link">Memory</Link>
        </div>

        <div className="message-list" role="log" aria-live="polite">
          {messages.map((msg: ChatMessage) => (
            <div key={msg.id} className={`message ${msg.role}`}>
              <div className="message-bubble">{msg.content}</div>
              <span className="message-time">{formatTime(msg.timestamp)}</span>
            </div>
          ))}
          <div ref={messageEndRef} />
        </div>

        <div className="chat-input-area">
          <div className="input-row">
            <textarea
              ref={textareaRef}
              id="question-input"
              className="question-input"
              placeholder="Ask about what you see…"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              aria-label="Question input"
            />
            <button
              id="mic-button"
              className={`mic-btn${listening ? ' listening' : ''}`}
              onClick={toggleMic}
              title={listening ? 'Stop listening' : 'Speak your question'}
              aria-label="Voice input"
            >
              🎤
            </button>
          </div>
        </div>
      </aside>
    </main>
  );
}

