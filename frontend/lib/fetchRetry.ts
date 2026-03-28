/**
 * Resilient fetch for demo: retries transient network errors and 408/429/5xx responses.
 */

import { API_MAX_ATTEMPTS, API_RETRY_BASE_MS, API_RETRY_MAX_DELAY_MS } from './constants';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** HTTP statuses worth another attempt after backoff. */
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

/**
 * GET/POST/PATCH/DELETE with exponential backoff + jitter.
 * Does not retry 401/404/422 or other client errors (except 408/429).
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<Response> {
  let lastErr: unknown;

  for (let attempt = 1; attempt <= API_MAX_ATTEMPTS; attempt++) {
    try {
      const resp = await fetch(input, init);

      if (resp.ok) return resp;

      const status = resp.status;

      if (status === 401 || status === 404 || status === 422) {
        return resp;
      }

      if (status >= 400 && status < 500 && !RETRYABLE.has(status)) {
        return resp;
      }

      if (status >= 500 && !RETRYABLE.has(status)) {
        return resp;
      }

      if (attempt === API_MAX_ATTEMPTS) {
        return resp;
      }

      let delay = Math.min(API_RETRY_MAX_DELAY_MS, API_RETRY_BASE_MS * 2 ** (attempt - 1));
      if (status === 429) {
        const ra = resp.headers.get('Retry-After');
        if (ra) {
          const sec = parseInt(ra, 10);
          if (!Number.isNaN(sec)) {
            delay = Math.max(delay, Math.min(sec * 1000, 15_000));
          }
        }
      }
      await sleep(delay + Math.random() * 300);
    } catch (e) {
      lastErr = e;
      if (attempt === API_MAX_ATTEMPTS) {
        if (e instanceof Error) throw e;
        throw new Error('Connection interrupted.');
      }
      const delay = Math.min(
        API_RETRY_MAX_DELAY_MS,
        API_RETRY_BASE_MS * 2 ** (attempt - 1),
      );
      await sleep(delay + Math.random() * 300);
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('Connection interrupted.');
}
