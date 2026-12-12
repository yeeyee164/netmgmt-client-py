import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DeviceProfileResponseSchema,
  SessionInfoResponseSchema,
} from '../../api/types';
import { ToastProvider } from '../../components/ToastProvider';
import { resetSessionAuditStoreForTests } from '../devices/sessionStore';
import { WorkbenchPage } from './WorkbenchPage';

const DEVICES: DeviceProfileResponseSchema[] = [
  {
    device_id: 'srlinux-spine-01',
    target: '172.20.20.2:57400',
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
  {
    device_id: 'ocnos-pe-01',
    target: '172.20.20.5:830',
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
  },
];

function renderWorkbench(initialTarget = 'srlinux-spine-01') {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  function Harness() {
    const [target, setTarget] = useState(initialTarget);
    return (
      <WorkbenchPage
        devices={DEVICES}
        selectedTargetId={target}
        onSelectTarget={setTarget}
        queuedWorkbench={null}
        onConsumedQueuedWorkbench={vi.fn()}
      />
    );
  }

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <Harness />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('WorkbenchPage', () => {
  beforeEach(() => {
    resetSessionAuditStoreForTests();
    vi.restoreAllMocks();
  });

  it('switches tabs (Visual, YAML, REST DTO), runs Validate YANG, and executes unary pipeline', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/sessions') {
          return new Response('[]', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/operations/execute' && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as {
            validate_only?: boolean;
          };
          return new Response(
            JSON.stringify({
              target: '172.20.20.2:57400',
              protocol: 'gnmi',
              success: true,
              results: [
                {
                  op_type: 'capability',
                  op_id: null,
                  success: true,
                  data: body.validate_only ? { validated: true } : { ok: true },
                  error: null,
                  error_code: null,
                },
              ],
              error_summary: null,
              error_code: null,
              execution_time_ms: 19.2,
              stats: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    renderWorkbench('srlinux-spine-01');

    // Tab switching
    await user.click(screen.getByRole('tab', { name: /yaml manifest/i }));
    expect(
      screen.getByText(/Compatible with python client_main\.py/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /rest dto/i }));
    expect(
      screen.getByText(/POST \/api\/v1\/operations\/execute/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /visual pipeline/i }));

    // Validate YANG
    await user.click(screen.getByRole('button', { name: /validate yang/i }));
    await waitFor(() => {
      expect(screen.getByTestId('response-status-pill')).toHaveTextContent(
        'VALIDATED',
      );
    });

    // Run Pipeline
    await user.click(screen.getByRole('button', { name: /run pipeline/i }));
    await waitFor(() => {
      expect(screen.getByTestId('response-status-pill')).toHaveTextContent(
        '200 OK',
      );
    });

    const execCalls = fetchMock.mock.calls.filter(
      ([u]) => u === '/api/v1/operations/execute',
    );
    expect(execCalls).toHaveLength(2);
    expect(JSON.parse(String(execCalls[0][1]?.body)).validate_only).toBe(true);
    expect(JSON.parse(String(execCalls[1][1]?.body)).validate_only).toBe(false);
  });

  it('opens a NETCONF logical session and dispatches pipeline to /api/v1/sessions/{id}/operations', async () => {
    const user = userEvent.setup();
    const sessionRecord: SessionInfoResponseSchema = {
      session_id: 'sess-nc-999',
      device_id: 'ocnos-pe-01',
      target: '172.20.20.5:830',
      protocol: 'netconf',
      owner_id: 'anonymous',
      state: 'active',
      created_at: Date.now() / 1000,
      last_activity: Date.now() / 1000,
      expires_at: Date.now() / 1000 + 300,
      in_use: false,
      locked_datastores: [],
      has_uncommitted_changes: false,
    };
    let sessions: SessionInfoResponseSchema[] = [];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/v1/sessions' && method === 'GET') {
          return new Response(JSON.stringify(sessions), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/devices/ocnos-pe-01/sessions' && method === 'POST') {
          sessions = [sessionRecord];
          return new Response(JSON.stringify(sessionRecord), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/sessions/sess-nc-999/operations' && method === 'POST') {
          return new Response(
            JSON.stringify({
              target: '172.20.20.5:830',
              protocol: 'netconf',
              success: true,
              results: [
                {
                  op_type: 'lock',
                  op_id: null,
                  success: true,
                  data: { status: 'ok' },
                  error: null,
                  error_code: null,
                },
              ],
              error_summary: null,
              error_code: null,
              execution_time_ms: 42,
              stats: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    renderWorkbench('ocnos-pe-01');

    await user.click(screen.getByRole('button', { name: /open session/i }));
    await waitFor(() => {
      expect(screen.getByTestId('session-status-badge')).toHaveTextContent(
        'Session sess-nc-',
      );
    });

    await user.click(screen.getByRole('button', { name: /lock candidate/i }));
    await waitFor(() => {
      expect(screen.getByTestId('response-status-pill')).toHaveTextContent(
        '200 OK',
      );
    });
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) =>
          u === '/api/v1/sessions/sess-nc-999/operations' &&
          init?.method === 'POST',
      ),
    ).toBe(true);
  });
});
