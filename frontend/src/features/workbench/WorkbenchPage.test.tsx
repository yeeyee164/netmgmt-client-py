import { render, screen, waitFor, within } from '@testing-library/react';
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
import { resetWorkbenchStoreForTests } from './workbenchStore';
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

function renderWorkbench(
  initialTarget = 'srlinux-spine-01',
  onOpenSchemaProfile = vi.fn(),
) {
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
        onOpenSchemaProfile={onOpenSchemaProfile}
      />
    );
  }

  return {
    onOpenSchemaProfile,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <Harness />
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('WorkbenchPage', () => {
  beforeEach(() => {
    resetSessionAuditStoreForTests();
    resetWorkbenchStoreForTests();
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

  it('persists Saved Pipelines CRUD & Workbench draft across unmounts, opens Floating RPC Editor, and inspects YANG Profile', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/v1/sessions') {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/v1/schemas/profiles') {
        return new Response(
          JSON.stringify([
            {
              profile_id: 'dir:openconfig-demo',
              display_name: 'openconfig-demo',
              source_kind: 'directory',
              content_id: null,
              module_count: 1,
              declared_module_count: 1,
              device_keys: [],
              created_at: null,
              updated_at: null,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/v1/schemas/devices/')) {
        return new Response(
          JSON.stringify({
            device_id: 'srlinux-spine-01',
            target: '172.20.20.2:57400',
            protocol: 'gnmi',
            active_profile_id: 'dir:openconfig-demo',
            supported_models_count: 1,
            cached_models_count: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/schemas/profiles/dir%3Aopenconfig-demo/modules')) {
        return new Response(
          JSON.stringify([{ name: 'openconfig-interfaces', revision: '2024-04-04' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/schemas/profiles/dir%3Aopenconfig-demo/tree')) {
        return new Response(
          JSON.stringify({
            profile_id: 'dir:openconfig-demo',
            module_count: 1,
            nodes: [
              {
                id: 'mod:openconfig-interfaces',
                name: 'openconfig-interfaces',
                module: 'openconfig-interfaces',
                kind: 'module',
                path: '/openconfig-interfaces',
                config: true,
                type: 'module',
                constraint: null,
                description: null,
                keys: [],
                children: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { unmount, onOpenSchemaProfile } = renderWorkbench('srlinux-spine-01');

    // Save a new custom pipeline in Saved Pipelines
    const sidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    await user.click(within(sidebar).getByRole('button', { name: /save new pipeline/i }));
    await user.type(within(sidebar).getByLabelText(/new pipeline name/i), 'My Custom Check');
    await user.click(within(sidebar).getByRole('button', { name: /^save pipeline$/i }));
    expect(within(sidebar).getByText('My Custom Check')).toBeInTheDocument();

    // Open Floating RPC Editor via Pop Out Editor
    await user.click(screen.getByRole('button', { name: /^pop out editor$/i }));
    const floatingDialog = await screen.findByRole('dialog', {
      name: /floating rpc editor/i,
    });
    expect(floatingDialog).toBeInTheDocument();
    await user.click(
      within(floatingDialog).getByRole('button', { name: /close floating rpc editor/i }),
    );
    expect(
      screen.queryByRole('dialog', { name: /floating rpc editor/i }),
    ).not.toBeInTheDocument();

    // Inspect YANG Profile & open in YANG Explorer
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /inspect yang profile/i }),
      ).toBeEnabled();
    });
    await user.click(screen.getByRole('button', { name: /inspect yang profile/i }));
    const inspectorDialog = await screen.findByRole('dialog', {
      name: /yang profile inspector/i,
    });
    expect(
      await within(inspectorDialog).findByText(/openconfig-interfaces@2024-04-04/i),
    ).toBeInTheDocument();
    await user.click(
      within(inspectorDialog).getByRole('button', { name: /open in yang explorer/i }),
    );
    expect(onOpenSchemaProfile).toHaveBeenCalledWith('dir:openconfig-demo');

    // Switch protocol to NETCONF, unmount, and verify Saved Pipeline & draft persist on remount
    await user.click(screen.getByRole('button', { name: 'NETCONF' }));
    unmount();

    renderWorkbench('srlinux-spine-01');
    const remountedSidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    expect(within(remountedSidebar).getByText('My Custom Check')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'NETCONF' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('saves and sequentially executes mixed GNMI+NETCONF pipelines across dual targets without wiping steps', async () => {
    const user = userEvent.setup();
    const sentPayloads: Array<Record<string, unknown>> = [];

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
            protocol: string;
            device_id: string;
            operations: Array<{ op_type: string }>;
          };
          sentPayloads.push(body);
          return new Response(
            JSON.stringify({
              target:
                body.protocol === 'gnmi'
                  ? '172.20.20.2:57400'
                  : '172.20.20.5:830',
              protocol: body.protocol,
              success: true,
              results: body.operations.map((op) => ({
                op_type: op.op_type,
                op_id: null,
                success: true,
                data: { ok: true },
                error: null,
                error_code: null,
              })),
              error_summary: null,
              error_code: null,
              execution_time_ms: 15,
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

    // Switch tab to NETCONF without wiping existing gNMI steps, then add a NETCONF lock step
    await user.click(screen.getByRole('button', { name: 'NETCONF' }));
    const sidebar = screen.getByRole('complementary', { name: 'Saved Pipelines' });
    await user.click(within(sidebar).getByRole('button', { name: /^\+ lock$/i }));

    expect(screen.getByTestId('ordered-steps-protocol-badge')).toHaveTextContent(
      'GNMI+NETCONF',
    );
    expect(screen.getByTestId('mixed-pipeline-badge')).toHaveTextContent(
      'GNMI+NETCONF',
    );
    expect(screen.getByLabelText(/gnmi target/i)).toHaveValue('srlinux-spine-01');
    expect(screen.getByLabelText(/netconf target/i)).toHaveValue('ocnos-pe-01');

    // Save pipeline while on NETCONF tab -> badge must still derive GNMI+NETCONF
    await user.click(within(sidebar).getByRole('button', { name: /save new pipeline/i }));
    await user.type(within(sidebar).getByLabelText(/new pipeline name/i), 'Hybrid Ops');
    await user.click(within(sidebar).getByRole('button', { name: /^save pipeline$/i }));
    const hybridCard = within(sidebar)
      .getByText('Hybrid Ops')
      .closest('button') as HTMLElement;
    expect(within(hybridCard).getByText('GNMI+NETCONF')).toBeInTheDocument();

    // Execute mixed pipeline -> dispatches 2 sequential requests with strict schemas
    await user.click(screen.getByRole('button', { name: /run pipeline/i }));
    await waitFor(() => {
      expect(screen.getByTestId('response-status-pill')).toHaveTextContent(
        '200 OK',
      );
    });

    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[0]).toMatchObject({
      device_id: 'srlinux-spine-01',
      protocol: 'gnmi',
    });
    expect(sentPayloads[1]).toMatchObject({
      device_id: 'ocnos-pe-01',
      protocol: 'netconf',
    });
    for (const payload of sentPayloads) {
      for (const op of payload.operations as Array<Record<string, unknown>>) {
        expect('protocol' in op).toBe(false);
      }
    }
  });
});
