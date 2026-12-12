import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DeviceProfileResponseSchema,
  SubscriptionInfoResponseSchema,
} from '../../api/types';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { TelemetryStudioPage } from './TelemetryStudioPage';

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  emitOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  close(code?: number, reason?: string) {
    this.closeCalls.push({ code, reason });
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code: code ?? 1000, reason: reason ?? '' } as CloseEvent);
  }
}

const DEVICES: DeviceProfileResponseSchema[] = [
  {
    device_id: 'ceos-1',
    target: '10.0.0.10:57400',
    protocol: 'gnmi',
    username: 'admin',
    has_password: true,
    has_tls_ca: false,
    has_tls_cert: false,
    has_tls_key: false,
    has_ssh_key: false,
    skip_verify: true,
    insecure: true,
    tls_server_name: null,
    tls_version: null,
    gnmi_use_tunnel: false,
    gnmi_target_name: null,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: status === 204 ? {} : { 'Content-Type': 'application/json' },
  });
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </ThemeProvider>
    );
  };
}

describe('TelemetryStudioPage', () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.stubGlobal('WebSocket', originalWebSocket);
    vi.stubGlobal('fetch', originalFetch);
    vi.restoreAllMocks();
  });

  it('creates, polls, streams over WS, keeps subscription alive on unmount, and deletes only on explicit Stop Stream', async () => {
    let subscriptions: SubscriptionInfoResponseSchema[] = [
      {
        subscription_id: 'sub-poll-1',
        session_id: null,
        target: '10.0.0.10:57400',
        protocol: 'gnmi',
        subscription_name: 'if-poll',
        owner_id: null,
        created_at: 1700000000,
        stopped_at: null,
        is_alive: true,
        state: 'active',
        error: null,
        is_poll_mode: true,
        dropped_count: 0,
      },
    ];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (url.endsWith('/api/v1/subscriptions') && method === 'GET') {
          return jsonResponse(subscriptions);
        }

        if (url.endsWith('/api/v1/subscriptions') && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}'));
          const newName =
            parsed.operations?.[0]?.options?.subscription_name ?? 'created-sub';
          const createdInfo: SubscriptionInfoResponseSchema = {
            subscription_id: 'sub-live-2',
            session_id: null,
            target: '10.0.0.10:57400',
            protocol: 'gnmi',
            subscription_name: newName,
            owner_id: null,
            created_at: 1700000010,
            stopped_at: null,
            is_alive: true,
            state: 'active',
            error: null,
            is_poll_mode: false,
            dropped_count: 0,
          };
          subscriptions = [createdInfo, ...subscriptions];
          return jsonResponse(
            {
              subscription_id: 'sub-live-2',
              target: '10.0.0.10:57400',
              protocol: 'gnmi',
              subscription_name: newName,
              state: 'active',
              owner_id: null,
            },
            201
          );
        }

        if (url.endsWith('/api/v1/subscriptions/sub-poll-1/poll') && method === 'POST') {
          return jsonResponse({
            subscription_id: 'sub-poll-1',
            status: 'poll_dispatched',
          });
        }

        if (url.endsWith('/api/v1/subscriptions/sub-live-2') && method === 'DELETE') {
          subscriptions = subscriptions.filter(
            (s) => s.subscription_id !== 'sub-live-2'
          );
          return jsonResponse(null, 204);
        }

        return jsonResponse({ detail: `Unhandled ${method} ${url}` }, 404);
      }
    );

    vi.stubGlobal('fetch', fetchMock);

    const Wrapper = createWrapper();
    const onConsumedTelemetryPath = vi.fn();

    const { unmount } = render(
      <Wrapper>
        <TelemetryStudioPage
          devices={DEVICES}
          selectedTargetId="ceos-1"
          onSelectTarget={vi.fn()}
          queuedTelemetryPath="/interfaces/interface[name=Ethernet1]/state/counters"
          onConsumedTelemetryPath={onConsumedTelemetryPath}
        />
      </Wrapper>
    );

    // Queued YANG path prefills NewSubscriptionForm
    await waitFor(() => {
      expect(onConsumedTelemetryPath).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByLabelText(/subscription paths/i)
    ).toHaveValue('/interfaces/interface[name=Ethernet1]/state/counters');

    // Wait for initial subscription registry load and WS attachment
    await screen.findByText('if-poll');
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBeGreaterThanOrEqual(1);
    });

    // Trigger on-demand poll
    fireEvent.click(
      screen.getByRole('button', { name: /trigger poll for if-poll/i })
    );
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, opts]) =>
            String(u).endsWith('/api/v1/subscriptions/sub-poll-1/poll') &&
            (opts?.method ?? 'GET') === 'POST'
        )
      ).toBe(true);
    });

    // Create a new subscription
    fireEvent.change(screen.getByLabelText(/subscription name/i), {
      target: { value: 'counters-stream' },
    });
    fireEvent.click(screen.getByRole('button', { name: /start subscription/i }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find(
        ([u, opts]) =>
          String(u).endsWith('/api/v1/subscriptions') &&
          (opts?.method ?? 'GET') === 'POST'
      );
      expect(postCall).toBeTruthy();
      const body = JSON.parse(String(postCall?.[1]?.body ?? '{}'));
      expect(body.device_id).toBe('ceos-1');
      expect(body.operations[0].op_type).toBe('subscribe');
      expect(body.operations[0].paths).toEqual([
        '/interfaces/interface[name=Ethernet1]/state/counters',
      ]);
    });

    // Emit live telemetry message on newest WS instance
    await waitFor(() => {
      expect(
        MockWebSocket.instances.some((ws) => ws.url.includes('sub-live-2'))
      ).toBe(true);
    });
    const liveWs = MockWebSocket.instances.find((ws) =>
      ws.url.includes('sub-live-2')
    )!;

    act(() => {
      liveWs.emitOpen();
      liveWs.emitMessage({
        session_id: 'sub-live-2',
        target: '10.0.0.10:57400',
        protocol: 'gnmi',
        subscription_name: 'counters-stream',
        data: { in_octets: 98765 },
        timestamp: 1700000015,
        is_sync_marker: false,
        error: null,
        sequence: 1,
      });
    });

    await waitFor(() => {
      const consoleRegion = screen.getByRole('region', {
        name: /live stream console/i,
      });
      expect(within(consoleRegion).getByText(/"in_octets":98765/)).toBeInTheDocument();
    });

    // Explicit Stop Stream triggers DELETE
    fireEvent.click(
      screen.getByRole('button', { name: /stop stream counters-stream/i })
    );
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, opts]) =>
            String(u).endsWith('/api/v1/subscriptions/sub-live-2') &&
            (opts?.method ?? 'GET') === 'DELETE'
        )
      ).toBe(true);
    });

    // Record DELETE count before unmount; unmount must NOT send DELETE (AC-6)
    const deleteCountBeforeUnmount = fetchMock.mock.calls.filter(
      ([, opts]) => (opts?.method ?? 'GET') === 'DELETE'
    ).length;

    unmount();

    const deleteCountAfterUnmount = fetchMock.mock.calls.filter(
      ([, opts]) => (opts?.method ?? 'GET') === 'DELETE'
    ).length;
    expect(deleteCountAfterUnmount).toBe(deleteCountBeforeUnmount);
  });
});
