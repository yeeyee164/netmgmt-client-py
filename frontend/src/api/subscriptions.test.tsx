import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAuthState, setAuthCredentials } from './client';
import { useDevices, useRegisterDevice } from './devices';
import { useCreateSession } from './sessions';
import {
  useStopSubscription,
  useSubscriptionStream,
} from './subscriptions';
import type { StreamEventSchema } from './types';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent<string>) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  closeCalls: Array<number | undefined> = [];

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  emitOpen() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitMessage(payload: StreamEventSchema) {
    this.onmessage?.(
      new MessageEvent('message', { data: JSON.stringify(payload) }),
    );
  }

  close(code?: number) {
    this.readyState = 3;
    this.closeCalls.push(code);
  }
}

function makeEvent(seq: number): StreamEventSchema {
  return {
    session_id: 'sub-1',
    target: '172.20.20.2:57400',
    protocol: 'gnmi',
    subscription_name: 'if-counters',
    data: { seq },
    timestamp: 1700000000 + seq,
    is_sync_marker: false,
    error: null,
    sequence: seq,
  };
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('useSubscriptionStream', () => {
  beforeEach(() => {
    MockWebSocket.instances = [];
    clearAuthState();
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('connects to /api/v1/subscriptions/{id}/ws with ?token= only when auth is set', () => {
    const { unmount } = renderHook(() => useSubscriptionStream('sub/42'));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.instances[0].url).toMatch(
      /\/api\/v1\/subscriptions\/sub%2F42\/ws$/,
    );
    unmount();

    setAuthCredentials('tok-abc', 'admin');
    renderHook(() => useSubscriptionStream('sub-99'));
    expect(MockWebSocket.instances).toHaveLength(2);
    const wsUrl = new URL(MockWebSocket.instances[1].url);
    expect(wsUrl.pathname).toBe('/api/v1/subscriptions/sub-99/ws');
    expect(wsUrl.searchParams.get('token')).toBe('tok-abc');
  });

  it('caps buffered events at 500 and batches updates on flushIntervalMs', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSubscriptionStream('sub-1', { maxEvents: 500, flushIntervalMs: 150 }),
    );
    const ws = MockWebSocket.instances[0];

    act(() => {
      ws.emitOpen();
      for (let i = 1; i <= 600; i += 1) {
        ws.emitMessage(makeEvent(i));
      }
    });

    // Not flushed until timer ticks
    expect(result.current.status).toBe('open');
    expect(result.current.events).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(160);
    });

    expect(result.current.totalReceived).toBe(600);
    expect(result.current.events).toHaveLength(500);
    expect(result.current.events[0].sequence).toBe(101);
    expect(result.current.events[499].sequence).toBe(600);
  });

  it('freezes visible events when paused, buffers incoming frames, and flushes on resume', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ paused }: { paused: boolean }) =>
        useSubscriptionStream('sub-1', { paused, flushIntervalMs: 100 }),
      { initialProps: { paused: false } },
    );
    const ws = MockWebSocket.instances[0];

    act(() => {
      ws.emitOpen();
      ws.emitMessage(makeEvent(1));
      vi.advanceTimersByTime(120);
    });
    expect(result.current.events.map((e) => e.sequence)).toEqual([1]);

    rerender({ paused: true });
    act(() => {
      ws.emitMessage(makeEvent(2));
      ws.emitMessage(makeEvent(3));
      vi.advanceTimersByTime(120);
    });

    expect(result.current.events.map((e) => e.sequence)).toEqual([1]);
    expect(result.current.bufferedWhilePaused).toBe(2);
    expect(result.current.totalReceived).toBe(3);

    rerender({ paused: false });
    expect(result.current.events.map((e) => e.sequence)).toEqual([1, 2, 3]);
    expect(result.current.bufferedWhilePaused).toBe(0);
  });

  it('closes only the WebSocket on unmount and never calls DELETE', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = renderHook(() => useSubscriptionStream('sub-1'));
    const ws = MockWebSocket.instances[0];
    unmount();

    expect(ws.closeCalls).toEqual([1000]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('REST React Query hooks', () => {
  beforeEach(() => {
    clearAuthState();
    vi.restoreAllMocks();
  });

  it('fetches devices, registers a device, creates a session, and stops a subscription', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/v1/devices' && method === 'GET') {
        return new Response(
          JSON.stringify([
            {
              device_id: 'r1',
              target: '10.0.0.1:57400',
              protocol: 'gnmi',
              username: 'admin',
              has_password: true,
              has_tls_ca: false,
              has_tls_cert: false,
              has_tls_key: false,
              has_ssh_key: false,
              skip_verify: true,
              insecure: false,
              tls_server_name: null,
              tls_version: null,
              gnmi_use_tunnel: false,
              gnmi_target_name: null,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/v1/devices' && method === 'POST') {
        return new Response(
          JSON.stringify({
            device_id: 'r2',
            target: '10.0.0.2:830',
            protocol: 'netconf',
            username: 'admin',
            has_password: true,
            has_tls_ca: false,
            has_tls_cert: false,
            has_tls_key: false,
            has_ssh_key: false,
            skip_verify: false,
            insecure: false,
            tls_server_name: null,
            tls_version: null,
            gnmi_use_tunnel: false,
            gnmi_target_name: null,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/v1/devices/r2/sessions' && method === 'POST') {
        return new Response(
          JSON.stringify({
            session_id: 'sess-1',
            device_id: 'r2',
            target: '10.0.0.2:830',
            protocol: 'netconf',
            owner_id: 'anonymous',
            state: 'active',
            created_at: 100,
            last_activity: 100,
            expires_at: 400,
            in_use: false,
            locked_datastores: [],
            has_uncommitted_changes: false,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/v1/subscriptions/sub-1' && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const wrapper = createWrapper();
    const { result: devicesResult } = renderHook(() => useDevices(), { wrapper });
    await waitFor(() => expect(devicesResult.current.isSuccess).toBe(true));
    expect(devicesResult.current.data?.[0].device_id).toBe('r1');

    const { result: registerResult } = renderHook(() => useRegisterDevice(), {
      wrapper,
    });
    await act(async () => {
      await registerResult.current.mutateAsync({
        device_id: 'r2',
        endpoint: { target: '10.0.0.2:830', protocol: 'netconf', username: 'admin' },
      });
    });

    const { result: sessionResult } = renderHook(() => useCreateSession(), {
      wrapper,
    });
    const session = await sessionResult.current.mutateAsync({
      deviceId: 'r2',
      payload: { protocol: 'netconf', ttl_seconds: 300 },
    });
    expect(session.session_id).toBe('sess-1');

    const { result: stopResult } = renderHook(() => useStopSubscription(), {
      wrapper,
    });
    await stopResult.current.mutateAsync('sub-1');

    expect(
      fetchMock.mock.calls.some(
        ([u, init]) =>
          u === '/api/v1/subscriptions/sub-1' && init?.method === 'DELETE',
      ),
    ).toBe(true);
  });
});
