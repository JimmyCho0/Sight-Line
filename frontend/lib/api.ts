import {
  ScanResponse,
  CompletionResponse,
  LearnMemoryPayload,
  LearnMemoryResponse,
  MemoryListResponse,
} from './types';
import { API_URL, API_KEY } from './constants';
import { fetchWithRetry } from './fetchRetry';

/** User-facing copy: avoid "fail/error/failed"; retries already happened in fetchWithRetry. */
function throwIfHttpError(resp: Response): void {
  if (resp.ok) return;
  switch (resp.status) {
    case 401:
      throw new Error('Add your API key in environment settings.');
    case 429:
      throw new Error('Too many requests right now—wait a few seconds.');
    case 422:
      throw new Error('Rephrase your question and try again.');
    case 404:
      throw new Error('That item is no longer here.');
    case 400:
      throw new Error('Nothing to update.');
    case 504:
      throw new Error('Still processing—try once more.');
    case 503:
    case 502:
      throw new Error('The service is busy—try again shortly.');
    default:
      if (resp.status >= 500) {
        throw new Error('The service is busy—try again shortly.');
      }
      throw new Error(`Request did not complete (${resp.status}).`);
  }
}

export async function callScan(image: string, question: string): Promise<ScanResponse> {
  const resp = await fetchWithRetry(`${API_URL}/api/scan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({ image, question }),
  });
  throwIfHttpError(resp);
  return resp.json() as Promise<ScanResponse>;
}

export async function callComplete(
  image: string,
  taskContext: string,
  referenceImage?: string | null,
): Promise<CompletionResponse> {
  const body: Record<string, string> = { image, task_context: taskContext };
  if (referenceImage) body.reference_image = referenceImage;
  const resp = await fetchWithRetry(`${API_URL}/api/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify(body),
  });
  throwIfHttpError(resp);
  return resp.json() as Promise<CompletionResponse>;
}

export async function callLearn(payload: LearnMemoryPayload): Promise<LearnMemoryResponse> {
  const resp = await fetchWithRetry(`${API_URL}/api/learn`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
  throwIfHttpError(resp);
  return resp.json() as Promise<LearnMemoryResponse>;
}

export async function callListMemories(): Promise<MemoryListResponse> {
  const resp = await fetchWithRetry(`${API_URL}/api/learn/memories`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
    },
  });
  throwIfHttpError(resp);
  return resp.json() as Promise<MemoryListResponse>;
}

export async function callDeleteMemory(id: string): Promise<{ ok: boolean; memories_total: number }> {
  const resp = await fetchWithRetry(`${API_URL}/api/learn/memories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
    },
  });
  throwIfHttpError(resp);
  return resp.json() as Promise<{ ok: boolean; memories_total: number }>;
}

export async function callPatchMemory(
  id: string,
  patch: {
    overlay_hint?: string;
    audio_response?: string;
    correction_note?: string;
    correction_entries?: { image: string; caption: string }[];
    correction_images?: string[];
  },
): Promise<void> {
  const resp = await fetchWithRetry(`${API_URL}/api/learn/memories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify(patch),
  });
  throwIfHttpError(resp);
}
