import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SchemaTreeResponseSchema } from '../../api/types';
import { SchemaExplorerPage } from './SchemaExplorerPage';

const MOCK_TREE: SchemaTreeResponseSchema = {
  profile_id: 'srlinux-24.3-oc',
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
      description: 'Top-level interface module',
      keys: [],
      children: [
        {
          id: 'oc-if-mtu',
          name: 'mtu',
          module: 'openconfig-interfaces',
          kind: 'leaf',
          path: '/openconfig-interfaces:interfaces/interface/config/mtu',
          config: true,
          type: 'uint16',
          constraint: 'range 68..9500',
          description: 'Max transmission unit',
          keys: [],
          children: [],
        },
        {
          id: 'oc-if-oper',
          name: 'oper-status',
          module: 'openconfig-interfaces',
          kind: 'leaf',
          path: '/openconfig-interfaces:interfaces/interface/state/oper-status',
          config: false,
          type: 'enumeration',
          constraint: 'UP | DOWN',
          description: 'Operational link state',
          keys: [],
          children: [],
        },
      ],
    },
  ],
};

function renderSchemaExplorer() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const onSendGet = vi.fn();
  const onSendSet = vi.fn();
  const onSubscribe = vi.fn();

  const utils = render(
    <QueryClientProvider client={client}>
      <SchemaExplorerPage
        selectedTargetId="srlinux-spine-01"
        onSendGet={onSendGet}
        onSendSet={onSendSet}
        onSubscribe={onSubscribe}
      />
    </QueryClientProvider>,
  );

  return { ...utils, onSendGet, onSendSet, onSubscribe };
}

describe('SchemaExplorerPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('disables Send SET on config=false nodes and validates invalid leaf values via /api/v1/schemas/validate without device RPCs', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/v1/schemas/profiles') {
          return new Response(
            JSON.stringify([
              {
                profile_id: 'srlinux-24.3-oc',
                content_id: 'sha123',
                module_count: 1,
                created_at: null,
                updated_at: null,
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === '/api/v1/schemas/statistics') {
          return new Response(
            JSON.stringify({ statistics: { schema_modules: 14 } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.startsWith('/api/v1/schemas/profiles/srlinux-24.3-oc/tree')) {
          return new Response(JSON.stringify(MOCK_TREE), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === '/api/v1/schemas/validate' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              valid: false,
              errors: ['Step 0 (set) mutation error: value 12000 out of range 68..9500'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const { onSendGet, onSendSet, onSubscribe } = renderSchemaExplorer();

    const tree = await screen.findByRole('tree', { name: 'YANG Module Tree' });
    const operItem = await within(tree).findByRole('treeitem', {
      name: /oper-status/i,
    });
    await user.click(operItem);

    // AC-3: read-only leaf disables Send SET
    expect(screen.getByRole('button', { name: /^send set$/i })).toBeDisabled();

    // Select rw leaf mtu
    const mtuItem = within(tree).getByRole('treeitem', { name: /mtu/i });
    await user.click(mtuItem);
    expect(screen.getByRole('button', { name: /^send set$/i })).toBeEnabled();

    // Test invalid value 12000
    const sandboxInput = screen.getByLabelText(/candidate leaf value/i);
    await user.type(sandboxInput, '12000');
    await user.click(screen.getByRole('button', { name: /test value/i }));

    await waitFor(() => {
      expect(screen.getByTestId('leaf-validation-badge')).toHaveTextContent(
        'Invalid',
      );
    });
    expect(screen.getByRole('alert')).toHaveTextContent('out of range 68..9500');
    // Must not touch /api/v1/operations/execute
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).includes('/operations/execute')),
    ).toBe(false);

    await user.click(screen.getByRole('button', { name: /send get to workbench/i }));
    expect(onSendGet).toHaveBeenCalledWith(
      '/openconfig-interfaces:interfaces/interface/config/mtu',
    );

    await user.click(screen.getByRole('button', { name: /^send set$/i }));
    expect(onSendSet).toHaveBeenCalledWith(
      '/openconfig-interfaces:interfaces/interface/config/mtu',
      '12000',
      'uint16',
    );

    await user.click(screen.getByRole('button', { name: /^subscribe$/i }));
    expect(onSubscribe).toHaveBeenCalledWith(
      '/openconfig-interfaces:interfaces/interface/config/mtu',
    );
  });
});
