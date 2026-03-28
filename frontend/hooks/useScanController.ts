'use client';
import { useState, useCallback } from 'react';
import { AppState, ChatMessage, ScanResponse, CompletionResponse } from '@/lib/types';
import { HIGH_CONFIDENCE, LOW_CONFIDENCE, COMPLETION_MIN_CONFIDENCE } from '@/lib/constants';
import { callScan, callComplete, callLearn } from '@/lib/api';
import type { LearnMemoryPayload } from '@/lib/types';

export type SaveLearningMode = 'auto' | 'manual';

export function useScanController() {
  const [appState, setAppState] = useState<AppState>('IDLE');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lastResponse, setLastResponse] = useState<ScanResponse | null>(null);
  /** Question for the active tracking session — used to auto-save memory on task completion. */
  const [lastQuestion, setLastQuestion] = useState('');

  const addMessage = useCallback((role: ChatMessage['role'], content: string) => {
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role, content, timestamp: Date.now() },
    ]);
  }, []);

  const scan = useCallback(async (image: string, question: string): Promise<ScanResponse | null> => {
    if (appState === 'ANALYZING') return null;

    setAppState('ANALYZING');
    addMessage('user', question);
    setLastResponse(null);
    setLastQuestion('');

    try {
      const result = await callScan(image, question);
      setLastResponse(result);

      if (result.error && result.confidence < LOW_CONFIDENCE) {
        addMessage('error', result.error || "I couldn't identify an object. Try holding it closer.");
        setAppState('ERROR');
        return null;
      }

      if (result.confidence < HIGH_CONFIDENCE) {
        const warning = result.confidence < LOW_CONFIDENCE
          ? "I couldn't identify an object clearly. Try holding it closer to the camera."
          : `${result.audio_response} (I'm not very confident about this.)`;
        addMessage('assistant', warning);
        setAppState('IDLE');
        return null;
      }

      if (result.safety_flag === 'unsafe') {
        addMessage('error', `⚠️ Safety warning: I can't recommend that action.`);
        setAppState('IDLE');
        return null;
      }

      const prefix = result.safety_flag === 'caution' ? '⚠️ Be careful — ' : '';
      addMessage('assistant', `${prefix}${result.audio_response}`);
      setLastQuestion(question);
      setAppState('TRACKING');
      return result;

    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Still connecting—try again.';
      addMessage('error', msg);
      setAppState('ERROR');
      return null;
    }
  }, [appState, addMessage]);

  const onTrackingLost = useCallback(() => {
    setAppState('IDLE');
  }, []);

  const saveToLearning = useCallback(
    async (payload: LearnMemoryPayload, options?: { mode?: SaveLearningMode }) => {
      const mode = options?.mode ?? 'manual';
      try {
        const r = await callLearn(payload);
        if (r.stored === false) {
          addMessage(
            'assistant',
            `Memory curator did not store this session${r.curator_note ? `: ${r.curator_note}` : '.'}`,
          );
          return r;
        }
        const n = r.memories_total;
        const memWord = n === 1 ? 'memory' : 'memories';
        const auto =
          `Learned automatically (${n} ${memWord} total). ` +
          `Baseline + completion frames and progress snapshots were reviewed; similar questions will reuse this context.`;
        const manual =
          `Saved to learning library (${n} ${memWord}). Future scans with similar questions will use this context.`;
        addMessage('assistant', mode === 'auto' ? auto : manual);
        return r;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not save memory.';
        addMessage('error', msg);
        return null;
      }
    },
    [addMessage],
  );

  /** Same as scan but no chat messages or app state — for silent re-lock while tracking. */
  const checkProgress = useCallback(
    async (
      image: string,
      taskContext: string,
      referenceImage?: string | null,
      options?: { quiet?: boolean; progressSnapshots?: string[] },
    ): Promise<CompletionResponse | null> => {
      if (appState !== 'TRACKING') return null;
      setAppState('CHECKING');
      try {
        const result = await callComplete(image, taskContext, referenceImage ?? undefined);
        if (result.error) {
          addMessage('error', result.error);
          setAppState('TRACKING');
          return null;
        }
        const done = result.task_complete && result.confidence >= COMPLETION_MIN_CONFIDENCE;
        if (done) {
          addMessage('assistant', `✓ ${result.completion_message}`);
          setAppState('COMPLETE');
          const lr = lastResponse;
          const q = lastQuestion.trim();
          if (lr && q) {
            void saveToLearning(
              {
                question: q,
                object_type: lr.object_type,
                target_part: lr.target_part,
                intent: lr.intent,
                overlay_hint: lr.overlay_hint ?? '',
                audio_response: lr.audio_response,
                image: referenceImage ?? undefined,
                image_completion: image,
                progress_snapshots: options?.progressSnapshots ?? [],
              },
              { mode: 'auto' },
            );
          }
          return result;
        }
        if (!options?.quiet) {
          addMessage('assistant', result.completion_message);
        }
        setAppState('TRACKING');
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Still connecting—try again.';
        addMessage('error', msg);
        setAppState('TRACKING');
        return null;
      }
    },
    [appState, addMessage, lastResponse, lastQuestion, saveToLearning],
  );

  const relocalize = useCallback(async (image: string, question: string): Promise<ScanResponse | null> => {
    try {
      const result = await callScan(image, question);
      setLastResponse(result);
      if (result.error && result.confidence < LOW_CONFIDENCE) return null;
      if (result.confidence < HIGH_CONFIDENCE) return null;
      if (result.safety_flag === 'unsafe') return null;
      return result;
    } catch {
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    setAppState('IDLE');
  }, []);

  return {
    appState,
    messages,
    lastResponse,
    scan,
    checkProgress,
    relocalize,
    saveToLearning,
    onTrackingLost,
    reset,
  };
}
