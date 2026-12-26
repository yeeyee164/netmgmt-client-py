import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DeviceProfileResponseSchema,
  StatsSnapshotResponseSchema,
} from '../../api/types';
import { ToastProvider } from '../../components/ToastProvider';
import { OverviewPage } from './OverviewPage';
import { resetSessionAuditStoreForTests } from './sessionStore';

const MOCK_DEVICES: DeviceProfileResponseSchema[] = [
  {
    device_id: 'srlinux-spine-01',
    target: '172.20.20.2:57400',
    protocol: 'gnmi',
    username: 'admin',
    has_password: true,
    has_tls_ca: true,
    has_tls_cert: true,
    has_tls_key: true,
    has_ssh_key: false,
    skip_verify: false,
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
    username: 'netops',
    has_password: false,
    has_tls_ca: false,
    has_tls_cert: false,
    has_tls_key: false,
    has_ssh_key: true,
    skip_verify: false,
    insecure: false,
    tls_server_name: null,
    tls_version: null,
    gnmi_use_tunnel: false,
    gnmi_target_name: null,
  },
];

const MOCK_STATS: StatsSnapshotResponseSchema = {
  generated_at_epoch: 1700000000,
  reset_generation: 0,
  scope: 'global',
  operations: {
    total: 20,
    succeeded: 19,
    failed: 1,
    aborted: 0,
    by_protocol: { gnmi: 14, netconf: 6 },
    by_target: {},
    by_op_type: {},
    errors_by_category: {},
    netconf_rollbacks: {},
    request_bytes_total: 1024,
    response_bytes_total: 4096,
    execution_latency: {
      count: 20,
      min_ms: 10,
      avg_ms: 42.4,
      p50_ms: 35,
      p95_ms: 118.2,
      p99_ms: 140,
      max_ms: 150,
    },
    connect_latency: {
      count: 0,
      min_ms: 0,
      avg_ms: 0,
      p50_ms: 0,
      p95_ms: 0,
      p99_ms: 0,
      max_ms: 0,
    },
    wire_rpc_latency: {
      count: 0,
      min_ms: 0,
      avg_ms: 0,
      p50_ms: 0,
      p95_ms: 0,
      p99_ms: 0,
      max_ms: 0,
    },
    overflow_operations: 0,
    evicted_targets_total: 0,
    target_cardinality_limit: 500,
  },
  subscriptions_active: 2,
  subscriptions: [
    {
      subscription_id: 'sub-1',
      protocol: 'gnmi',
      delivery_mode: 'periodic',
      target: '172.20.20.2:57400',
      owner_id: 'admin',
      active: true,
      uptime_seconds: 120,
      events_by_kind: { update: 50 },
      events_total: 50,
      event_rate_eps: 8.5,
      time_to_first_event_ms: 12,
      time_to_sync_ms: 25,
      queue_depth_current: 0,
      queue_depth_peak: 3,
      events_dropped: { queue_full: 1 },
      poll_triggers_total: 0,
      disconnect_reason: null,
    },
    {
      subscription_id: 'sub-2',
      protocol: 'netconf',
      delivery_mode: 'event_driven',
      target: '172.20.20.5:830',
      owner_id: 'admin',
      active: true,
      uptime_seconds: 80,
      events_by_kind: { notification: 12 },
      events_total: 12,
      event_rate_eps: 2.0,
      time_to_first_event_ms: 20,
      time_to_sync_ms: null,
      queue_depth_current: 0,
      queue_depth_peak: 1,
      events_dropped: {},
      poll_triggers_total: 0,
      disconnect_reason: null,
    },
  ],
  sessions: {
    active: 3,
    active_by_protocol: { netconf: 2, gnmi: 1 },
    created_total: 5,
    closed_by_reason: {},
    operations_per_session_avg: 4,
    datastore_locks_active: 1,
    datastore_lock_hold_ms: {
      count: 1,
      min_ms: 50,
      avg_ms: 50,
      p50_ms: 50,
      p95_ms: 50,
      p99_ms: 50,
      max_ms: 50,
    },
    idle_evictions_total: 0,
    orphaned_lock_reclaims_total: 0,
    reconnects_total: 0,
  },
  schemas: {
    validations_passed: 5,
    validations_failed: 0,
    validation_latency: {
      count: 5,
      min_ms: 1,
      avg_ms: 2,
      p50_ms: 2,
      p95_ms: 4,
      p99_ms: 4,
      max_ms: 4,
    },
    cache_hits: {},
    cache_misses: {},
    cache_hit_ratio: 1,
    profiles_loaded: 1,
    compile_latency: {
      count: 0,
      min_ms: 0,
      avg_ms: 0,
      p50_ms: 0,
      p95_ms: 0,
      p99_ms: 0,
      max_ms: 0,
    },
  },
  runtime: {
    process_uptime_seconds: 300,
    worker_threads_active: {},
    worker_semaphore_wait: {
      count: 0,
      min_ms: 0,
      avg_ms: 0,
      p50_ms: 0,
      p95_ms: 0,
      p99_ms: 0,
      max_ms: 0,
    },
    websocket_clients_active: {},
  },
};

function renderOverview(options?: {
  onGatherYang?: (device: DeviceProfileResponseSchema) => void;
}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const onOpenWorkbench = vi.fn();
  const onReplayAudit = vi.fn();
  const onOpenConnectionSettings = vi.fn();

  const utils = render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <OverviewPage
          onOpenWorkbench={onOpenWorkbench}
          onReplayAudit={onReplayAudit}
          onOpenConnectionSettings={onOpenConnectionSettings}
          onGatherYang={options?.onGatherYang}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );

  return {
    ...utils,
    onOpenWorkbench,
    onReplayAudit,
    onOpenConnectionSettings,
  };
}

describe('OverviewPage, KpiStrip, DeviceCard & AuditLogTable', () => {
  beforeEach(() => {
    resetSessionAuditStoreForTests();
    vi.restoreAllMocks();
  });

  it('renders live KPI metrics, redacted device security badges, and filters by protocol', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === '/api/v1/devices') {
          return new Response(JSON.stringify(MOCK_DEVICES), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/stats') {
          return new Response(JSON.stringify(MOCK_STATS), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderOverview();

    expect(await screen.findByText('srlinux-spine-01')).toBeInTheDocument();
    expect(screen.getByText('ocnos-pe-01')).toBeInTheDocument();

    expect(screen.getByTestId('kpi-device-count')).toHaveTextContent('2');
    expect(screen.getByTestId('kpi-session-count')).toHaveTextContent('3');
    expect(screen.getByTestId('kpi-lock-summary')).toHaveTextContent(
      '1 datastore lock active',
    );
    expect(screen.getByTestId('kpi-rpc-rate')).toHaveTextContent('95.0%');
    expect(screen.getByTestId('kpi-rpc-latency')).toHaveTextContent(
      'avg 42ms • p95 118ms (20 ops)',
    );
    expect(screen.getByTestId('kpi-stream-count')).toHaveTextContent('2');
    expect(screen.getByTestId('kpi-stream-rate')).toHaveTextContent(
      '10.5 events/sec • 1 drops',
    );

    expect(screen.getByText('mTLS (CA Verified)')).toBeInTheDocument();
    expect(screen.getByText('SSH Key')).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText(/filter devices by protocol/i),
      'netconf',
    );
    expect(screen.queryByText('srlinux-spine-01')).not.toBeInTheDocument();
    expect(screen.getByText('ocnos-pe-01')).toBeInTheDocument();
  });

  it('runs Test Caps, records RTT on the card, appends audit log, and triggers Replay & Workbench handoffs', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/devices') {
          return new Response(JSON.stringify(MOCK_DEVICES), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/stats') {
          return new Response(JSON.stringify(MOCK_STATS), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/operations/execute' && init?.method === 'POST') {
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
                  data: { models: ['openconfig-interfaces'] },
                  error: null,
                  error_code: null,
                },
              ],
              error_summary: null,
              error_code: null,
              execution_time_ms: 29.4,
              stats: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const { onOpenWorkbench, onReplayAudit } = renderOverview();

    const spineCard = await screen.findByRole('article', {
      name: 'Device srlinux-spine-01',
    });
    await user.click(
      within(spineCard).getByRole('button', { name: /test caps/i }),
    );

    await waitFor(() => {
      expect(within(spineCard).getByText('29 ms')).toBeInTheDocument();
    });

    const auditRegion = screen.getByRole('region', {
      name: /session rpc & pipeline audit log/i,
    });
    expect(within(auditRegion).getByText('srlinux-spine-01')).toBeInTheDocument();
    expect(within(auditRegion).getByText('capability')).toBeInTheDocument();
    expect(within(auditRegion).getByText('OK')).toBeInTheDocument();

    await user.click(within(auditRegion).getByRole('button', { name: /replay/i }));
    expect(onReplayAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'srlinux-spine-01',
        protocol: 'gnmi',
        steps: [{ op_type: 'capability' }],
      }),
    );

    await user.click(
      within(spineCard).getByRole('button', { name: /workbench/i }),
    );
    expect(onOpenWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({ device_id: 'srlinux-spine-01' }),
    );
  });

  it('expands clicked audit log rows to reveal request steps, step results, and response payload, and shows Gather YANG only on NETCONF cards', async () => {
    const user = userEvent.setup();
    const onGatherYang = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/devices') {
          return new Response(JSON.stringify(MOCK_DEVICES), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/stats') {
          return new Response(JSON.stringify(MOCK_STATS), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/operations/execute' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              target: '172.20.20.2:57400',
              protocol: 'gnmi',
              success: true,
              results: [
                {
                  op_type: 'capability',
                  op_id: 'cap-step',
                  success: true,
                  data: { models: ['openconfig-interfaces'] },
                  error: null,
                  error_code: null,
                },
              ],
              error_summary: null,
              error_code: null,
              execution_time_ms: 21.0,
              stats: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const { onReplayAudit } = renderOverview({ onGatherYang });

    const spineCard = await screen.findByRole('article', {
      name: 'Device srlinux-spine-01',
    });
    const netconfCard = screen.getByRole('article', {
      name: 'Device ocnos-pe-01',
    });

    expect(
      within(spineCard).queryByRole('button', { name: /gather yang/i }),
    ).not.toBeInTheDocument();
    const gatherBtn = within(netconfCard).getByRole('button', {
      name: /gather yang/i,
    });
    await user.click(gatherBtn);
    expect(onGatherYang).toHaveBeenCalledWith(
      expect.objectContaining({ device_id: 'ocnos-pe-01' }),
    );

    // Trigger Test Caps to create an audit entry
    await user.click(
      within(spineCard).getByRole('button', { name: /test caps/i }),
    );
    const auditRegion = screen.getByRole('region', {
      name: /session rpc & pipeline audit log/i,
    });
    const rowCell = await within(auditRegion).findByText('capability');
    await user.click(rowCell);

    expect(
      within(auditRegion).getByText(/request steps json/i),
    ).toBeInTheDocument();
    expect(
      within(auditRegion).getByText(/response payload/i),
    ).toBeInTheDocument();
    expect(
      within(auditRegion).getAllByText(/openconfig-interfaces/i).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      within(auditRegion).getByRole('button', { name: /copy json/i }),
    ).toBeInTheDocument();
    expect(
      within(auditRegion).getByRole('button', { name: /replay in workbench/i }),
    ).toBeInTheDocument();

    // Existing compact row Replay button still calls onReplay
    await user.click(within(auditRegion).getByRole('button', { name: /^replay$/i }));
    expect(onReplayAudit).toHaveBeenCalledTimes(1);

    // Import Config button opens ImportDevicesModal
    await user.click(screen.getByRole('button', { name: /import config/i }));
    expect(
      screen.getByRole('heading', { name: /import host device configs/i }),
    ).toBeInTheDocument();
  });
});
