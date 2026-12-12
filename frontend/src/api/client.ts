import { useSyncExternalStore } from 'react';
import type { HealthResponseSchema, ReadinessResponseSchema } from './types';

export interface AuthState {
  apiKey: string;
  ownerId: string;
  isConfigured: boolean;
}

let currentApiKey = '';
let currentOwnerId = '';
let cachedSnapshot: AuthState = {
  apiKey: '',
  ownerId: '',
  isConfigured: false,
};
const authListeners = new Set<() => void>();

function refreshSnapshot(): void {
  cachedSnapshot = {
    apiKey: currentApiKey,
    ownerId: currentOwnerId,
    isConfigured: currentApiKey.trim().length > 0,
  };
  for (const listener of authListeners) {
    listener();
  }
}

export function getAuthState(): AuthState {
  return cachedSnapshot;
}

export function setApiKey(apiKey: string): void {
  const next = apiKey.trim();
  if (next === currentApiKey) return;
  currentApiKey = next;
  refreshSnapshot();
}

export function setOwnerId(ownerId: string): void {
  const next = ownerId.trim();
  if (next === currentOwnerId) return;
  currentOwnerId = next;
  refreshSnapshot();
}

export function setAuthCredentials(apiKey: string, ownerId: string): void {
  const nextKey = apiKey.trim();
  const nextOwner = ownerId.trim();
  if (nextKey === currentApiKey && nextOwner === currentOwnerId) return;
  currentApiKey = nextKey;
  currentOwnerId = nextOwner;
  refreshSnapshot();
}

export function clearAuthState(): void {
  if (currentApiKey === '' && currentOwnerId === '') return;
  currentApiKey = '';
  currentOwnerId = '';
  refreshSnapshot();
}

export function subscribeAuthState(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function useAuthState(): AuthState {
  return useSyncExternalStore(subscribeAuthState, getAuthState, getAuthState);
}

export type ApiErrorCategory =
  | 'validation'
  | 'auth'
  | 'not_found'
  | 'conflict'
  | 'upstream'
  | 'network'
  | 'server';

export function statusToCategory(status: number): ApiErrorCategory {
  if (status === 400 || status === 422) return 'validation';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 502 || status === 504) return 'upstream';
  if (status === 0) return 'network';
  return 'server';
}

export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly target: string | null;
  readonly category: ApiErrorCategory;
  readonly details?: unknown;

  constructor(
    status: number,
    errorCode: string,
    message: string,
    target: string | null = null,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.target = target;
    this.category = statusToCategory(status);
    this.details = details;
  }
}

export type QueryParamValue = string | number | boolean | undefined | null;

function appendQueryParams(
  searchParams: URLSearchParams,
  params?: Record<string, QueryParamValue>,
): void {
  if (!params) return;
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  }
}

function buildUrl(
  path: string,
  params?: Record<string, QueryParamValue>,
): string {
  if (!params) return path;
  const search = new URLSearchParams();
  appendQueryParams(search, params);
  const qs = search.toString();
  if (!qs) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`;
}

interface PydanticDetailItem {
  loc?: Array<string | number>;
  msg?: string;
  type?: string;
}

function parseErrorBody(
  status: number,
  rawText: string,
  parsedJson: unknown,
): ApiError {
  if (parsedJson && typeof parsedJson === 'object') {
    const record = parsedJson as Record<string, unknown>;
    if (
      typeof record.error_code === 'string' &&
      typeof record.message === 'string'
    ) {
      return new ApiError(
        status,
        record.error_code,
        record.message,
        typeof record.target === 'string' ? record.target : null,
        parsedJson,
      );
    }
    if (Array.isArray(record.detail)) {
      const items = record.detail as PydanticDetailItem[];
      const formatted = items
        .map((item) => {
          const loc = Array.isArray(item.loc) ? item.loc.join('.') : '';
          const msg = typeof item.msg === 'string' ? item.msg : 'Invalid value';
          return loc ? `${loc}: ${msg}` : msg;
        })
        .join('; ');
      return new ApiError(
        status,
        'VALIDATION_ERROR',
        formatted || 'Request validation failed.',
        null,
        parsedJson,
      );
    }
    if (typeof record.detail === 'string') {
      return new ApiError(
        status,
        status === 401 ? 'UNAUTHORIZED' : 'HTTP_ERROR',
        record.detail,
        null,
        parsedJson,
      );
    }
  }
  const fallback = rawText.trim() || `Request failed with HTTP ${status}`;
  return new ApiError(status, `HTTP_${status}`, fallback, null, parsedJson);
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  json?: unknown;
  body?: BodyInit | null;
  params?: Record<string, QueryParamValue>;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { json, body, params, headers: initHeaders, ...rest } = options;
  const url = buildUrl(path, params);

  const headers = new Headers(initHeaders);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (json !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const auth = getAuthState();
  if (auth.apiKey && !headers.has('X-API-Key')) {
    headers.set('X-API-Key', auth.apiKey);
  }
  if (auth.ownerId && !headers.has('X-Owner-Id')) {
    headers.set('X-Owner-Id', auth.ownerId);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers,
      body: json !== undefined ? JSON.stringify(json) : body,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Network connection failed';
    throw new ApiError(0, 'NETWORK_ERROR', message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    throw parseErrorBody(response.status, rawText, parsed);
  }

  return (parsed ?? undefined) as T;
}

export function buildWebSocketUrl(
  path: string,
  params?: Record<string, QueryParamValue>,
): string {
  const isHttps =
    typeof window !== 'undefined' && window.location.protocol === 'https:';
  const wsProto = isHttps ? 'wss:' : 'ws:';
  const host =
    typeof window !== 'undefined' && window.location.host
      ? window.location.host
      : '127.0.0.1:8000';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${wsProto}//${host}${normalizedPath}`);

  appendQueryParams(url.searchParams, params);

  const auth = getAuthState();
  if (auth.apiKey) {
    url.searchParams.set('token', auth.apiKey);
  }

  return url.toString();
}

export function fetchHealth(): Promise<HealthResponseSchema> {
  return apiRequest<HealthResponseSchema>('/healthz');
}

export function fetchReadiness(): Promise<ReadinessResponseSchema> {
  return apiRequest<ReadinessResponseSchema>('/readyz');
}
