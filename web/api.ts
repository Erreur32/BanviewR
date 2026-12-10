import type { ApiErrorCode, ApiErrorResult, ApiResponse } from '../shared/api.ts';
import { useReauthStore } from './stores/reauthStore.ts';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function isApiError(result: unknown): result is ApiErrorResult {
  return typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false;
}

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new ApiError('INTERNAL', `HTTP ${res.status}`);
  const { result } = (await res.json()) as ApiResponse<T | ApiErrorResult>;
  if (isApiError(result)) {
    // Sensitive admin change: ask the password once, then send the same call again
    if (result.code === 'REAUTH_REQUIRED' && !retried && (await useReauthStore.getState().ask())) {
      return request<T>(method, path, body, true);
    }
    throw new ApiError(result.code, result.error);
  }
  return result;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};
