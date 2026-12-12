import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionSettingsModal } from '../components/ConnectionSettingsModal';
import { ToastProvider } from '../components/ToastProvider';
import {
  ApiError,
  apiRequest,
  buildWebSocketUrl,
  clearAuthState,
  getAuthState,
  setAuthCredentials,
} from './client';

describe('API client, error normalization & in-memory auth', () => {
  beforeEach(() => {
    clearAuthState();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('attaches X-API-Key and X-Owner-Id only when configured in memory and never writes browser storage', async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/v1/devices');
    const firstHeaders = fetchMock.mock.calls[0][1]?.headers as Headers;
    expect(firstHeaders.has('X-API-Key')).toBe(false);
    expect(firstHeaders.has('X-Owner-Id')).toBe(false);

    setAuthCredentials('secret-token-123', 'netops-admin');
    await apiRequest('/api/v1/devices', { params: { protocol: 'gnmi', empty: undefined } });

    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/devices?protocol=gnmi');
    const secondHeaders = fetchMock.mock.calls[1][1]?.headers as Headers;
    expect(secondHeaders.get('X-API-Key')).toBe('secret-token-123');
    expect(secondHeaders.get('X-Owner-Id')).toBe('netops-admin');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('handles 204 No Content cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    const result = await apiRequest<void>('/api/v1/devices/r1', { method: 'DELETE' });
    expect(result).toBeUndefined();
  });

  it.each([
    [400, 'FORBIDDEN_FILESYSTEM_PATH', 'Paths rejected', 'validation'],
    [401, 'UNAUTHORIZED', 'Missing auth', 'auth'],
    [403, 'FORBIDDEN', 'Admin scope required', 'auth'],
    [404, 'DEVICE_NOT_FOUND', 'Device not found', 'not_found'],
    [409, 'SESSION_CONFLICT', 'Lock held by another request', 'conflict'],
    [502, 'CONNECT_FAILED', 'SSH handshake failed', 'upstream'],
  ] as const)(
    'normalizes HTTP %i ApplicationError payload into ApiError (%s)',
    async (status, errorCode, message, expectedCategory) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({ error_code: errorCode, message, target: 'r1' }),
            { status, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      );

      let caught: unknown;
      try {
        await apiRequest('/api/v1/operations/execute', { method: 'POST', json: {} });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      const apiErr = caught as ApiError;
      expect(apiErr.status).toBe(status);
      expect(apiErr.errorCode).toBe(errorCode);
      expect(apiErr.message).toBe(message);
      expect(apiErr.target).toBe('r1');
      expect(apiErr.category).toBe(expectedCategory);
    },
  );

  it('normalizes FastAPI 422 Pydantic validation detail arrays', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: [
              { loc: ['body', 'operations', 0, 'op_type'], msg: 'Field required', type: 'missing' },
            ],
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    await expect(apiRequest('/api/v1/operations/execute', { method: 'POST', json: {} })).rejects.toMatchObject({
      status: 422,
      errorCode: 'VALIDATION_ERROR',
      category: 'validation',
      message: 'body.operations.0.op_type: Field required',
    });
  });

  it('normalizes network errors into ApiError(0, NETWORK_ERROR)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiRequest('/readyz')).rejects.toMatchObject({
      status: 0,
      errorCode: 'NETWORK_ERROR',
      category: 'network',
      message: 'Failed to fetch',
    });
  });

  it('builds WebSocket URLs and appends ?token= only when API key is configured', () => {
    const urlNoAuth = buildWebSocketUrl('/api/v1/subscriptions/sub-1/ws');
    expect(urlNoAuth).toMatch(/^ws:\/\/[^/]+\/api\/v1\/subscriptions\/sub-1\/ws$/);
    expect(urlNoAuth).not.toContain('token=');

    setAuthCredentials('ws-secret', 'op1');
    const urlWithAuth = buildWebSocketUrl('/api/v1/stats/ws', {
      interval_ms: 1000,
      scope: 'tenant',
    });
    const parsed = new URL(urlWithAuth);
    expect(parsed.pathname).toBe('/api/v1/stats/ws');
    expect(parsed.searchParams.get('interval_ms')).toBe('1000');
    expect(parsed.searchParams.get('scope')).toBe('tenant');
    expect(parsed.searchParams.get('token')).toBe('ws-secret');
  });
});

describe('ConnectionSettingsModal', () => {
  beforeEach(() => {
    clearAuthState();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('saves and clears credentials in memory without touching localStorage or sessionStorage', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSaved = vi.fn();

    render(
      <ToastProvider>
        <ConnectionSettingsModal open={true} onClose={onClose} onSaved={onSaved} />
      </ToastProvider>,
    );

    const apiKeyInput = screen.getByLabelText(/api key/i);
    const ownerInput = screen.getByLabelText(/dev owner id/i);

    await user.type(apiKeyInput, 'my-secret-key');
    await user.type(ownerInput, 'alice');
    await user.click(screen.getByRole('button', { name: /save in memory/i }));

    expect(getAuthState()).toEqual({
      apiKey: 'my-secret-key',
      ownerId: 'alice',
      isConfigured: true,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await user.click(screen.getByRole('button', { name: /clear credentials/i }));
    expect(getAuthState()).toEqual({
      apiKey: '',
      ownerId: '',
      isConfigured: false,
    });
  });
});
