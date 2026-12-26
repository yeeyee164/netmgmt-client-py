import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DeviceProfileResponseSchema,
  SchemaProfileSummarySchema,
  SchemaTreeResponseSchema,
} from '../../api/types';
import { ToastProvider } from '../../components/ToastProvider';
import { SchemaExplorerPage } from './SchemaExplorerPage';

const MOCK_DEVICES: DeviceProfileResponseSchema[] = [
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

const POPULATED_TREE: SchemaTreeResponseSchema = {
  profile_id: 'device:172.20.20.5:830',
  module_count: 1,
  nodes: [
    {
      id: 'mod:ietf-interfaces',
      name: 'ietf-interfaces',
      module: 'ietf-interfaces',
      kind: 'module',
      path: '/ietf-interfaces',
      config: true,
      type: 'module',
      constraint: null,
      description: 'IETF interfaces module',
      keys: [],
      children: [],
    },
  ],
};

function renderExplorerWithDevices() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <SchemaExplorerPage
          selectedTargetId="ocnos-pe-01"
          devices={MOCK_DEVICES}
          onSendGet={vi.fn()}
          onSendSet={vi.fn()}
          onSubscribe={vi.fn()}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('NetconfYangGathererModal & SchemaExplorerPage gather workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('discovers <hello> capabilities only on demand, fetches missing models via <get-schema>, and auto-selects the new device profile', async () => {
    const user = userEvent.setup();
    let profiles: SchemaProfileSummarySchema[] = [];
    let fetchRequestBody: Record<string, unknown> | null = null;
    let discoverCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/schemas/profiles') {
          return new Response(JSON.stringify(profiles), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/schemas/statistics') {
          return new Response(
            JSON.stringify({ statistics: { schema_modules: profiles.length } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          url.startsWith('/api/v1/schemas/netconf/ocnos-pe-01/models') &&
          (!init?.method || init.method === 'GET')
        ) {
          discoverCalls += 1;
          return new Response(
            JSON.stringify({
              device_id: 'ocnos-pe-01',
              target: '172.20.20.5:830',
              profile_id: 'device:172.20.20.5:830',
              capabilities_count: 15,
              total_models: 2,
              cached_count: 1,
              models: [
                {
                  name: 'ietf-yang-types',
                  revision: '2013-07-15',
                  namespace: 'urn:ietf:params:xml:ns:yang:ietf-yang-types',
                  features: [],
                  cached: true,
                  cached_revision: '2013-07-15',
                  source: 'netconf',
                  last_seen: null,
                },
                {
                  name: 'ietf-interfaces',
                  revision: '2018-02-20',
                  namespace: 'urn:ietf:params:xml:ns:yang:ietf-interfaces',
                  features: ['if-mib'],
                  cached: false,
                  cached_revision: null,
                  source: null,
                  last_seen: null,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          url === '/api/v1/schemas/netconf/ocnos-pe-01/fetch' &&
          init?.method === 'POST'
        ) {
          fetchRequestBody = JSON.parse(String(init.body)) as Record<
            string,
            unknown
          >;
          profiles = [
            {
              profile_id: 'device:172.20.20.5:830',
              display_name: '172.20.20.5:830 (ocnos-pe-01)',
              source_kind: 'device_view',
              content_id: 'dev-ocnos',
              module_count: 2,
              declared_module_count: 2,
              device_keys: ['172.20.20.5:830'],
              created_at: null,
              updated_at: null,
            },
          ];
          return new Response(
            JSON.stringify({
              device_id: 'ocnos-pe-01',
              target: '172.20.20.5:830',
              profile_id: 'device:172.20.20.5:830',
              fetched_count: 1,
              failed_count: 0,
              results: [
                {
                  name: 'ietf-interfaces',
                  revision: '2018-02-20',
                  success: true,
                  error: null,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          url.startsWith(
            '/api/v1/schemas/profiles/device%3A172.20.20.5%3A830/tree',
          )
        ) {
          return new Response(JSON.stringify(POPULATED_TREE), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderExplorerWithDevices();

    // Empty state renders Gather NETCONF YANG Models button
    const gatherBtn = await screen.findByRole('button', {
      name: /gather netconf yang models/i,
    });
    await user.click(gatherBtn);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    // Should NOT auto-call <hello> discovery before clicking Query
    expect(discoverCalls).toBe(0);

    await user.click(
      within(dialog).getByRole('button', {
        name: /query <hello> capabilities/i,
      }),
    );

    expect(await within(dialog).findByText('ietf-interfaces')).toBeInTheDocument();
    expect(within(dialog).getByText('ietf-yang-types')).toBeInTheDocument();
    expect(discoverCalls).toBe(1);

    // Pick missing models + optional directory profile
    await user.click(
      within(dialog).getByRole('button', { name: /select missing/i }),
    );
    expect(within(dialog).getByText('1 model(s) selected')).toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText(/target directory profile/i),
      'ocnos-edge',
    );
    await user.click(
      within(dialog).getByRole('button', {
        name: /gather selected models/i,
      }),
    );

    await waitFor(() => {
      expect(
        within(dialog).getByText(/gathered 1 model\(s\)/i),
      ).toBeInTheDocument();
    });
    expect(fetchRequestBody).toEqual({
      models: [{ name: 'ietf-interfaces', revision: '2018-02-20' }],
      target_profile_dir: 'ocnos-edge',
    });

    await user.click(
      within(dialog).getByRole('button', { name: /browse profile in explorer/i }),
    );

    // Explorer should switch from empty state to populated device profile tree
    const tree = await screen.findByRole('tree', { name: 'YANG Module Tree' });
    expect(
      await within(tree).findByRole('treeitem', { name: /ietf-interfaces/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Device View')).toBeInTheDocument();
  });
});

