import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ToastProvider';
import { ImportDevicesModal } from './ImportDevicesModal';

function renderImportModal(props?: {
  onClose?: () => void;
  onImported?: () => void;
}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const onClose = props?.onClose ?? vi.fn();
  const onImported = props?.onImported ?? vi.fn();

  return {
    onClose,
    onImported,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ImportDevicesModal
            open={true}
            onClose={onClose}
            onImported={onImported}
          />
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('ImportDevicesModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('uploads testing_env.json content to POST /api/v1/devices/import and reports imported and skipped devices', async () => {
    const user = userEvent.setup();
    let capturedBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/v1/devices/import' && init?.method === 'POST') {
          capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              imported_count: 2,
              devices: [
                {
                  device_id: 'leaf-01',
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
                  device_id: 'pe-01',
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
              ],
              skipped: ['broken-entry'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const { onImported } = renderImportModal();

    const jsonText = JSON.stringify({
      gnmi: { targets: [{ name: 'leaf-01', target: '172.20.20.2:57400' }] },
      netconf: { targets: [{ name: 'pe-01', target: '172.20.20.5:830' }] },
    });
    const file = new File([jsonText], 'my_testing_env.json', {
      type: 'application/json',
    });

    const fileInput = screen.getByLabelText(/select device config file/i);
    await user.upload(fileInput, file);

    await waitFor(() => {
      expect(screen.getByLabelText(/device config content/i)).toHaveValue(
        jsonText,
      );
    });

    await user.click(
      screen.getByLabelText(/overwrite \/ replace devices/i),
    );
    await user.click(screen.getByRole('button', { name: /^import devices$/i }));

    await waitFor(() => {
      expect(screen.getByText(/imported 2 devices/i)).toBeInTheDocument();
    });

    expect(capturedBody).toEqual({
      content: jsonText,
      filename: 'my_testing_env.json',
      replace_existing: true,
    });
    expect(screen.getByText(/skipped \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText('broken-entry')).toBeInTheDocument();
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('submits pasted YAML config and surfaces actionable guidance on FORBIDDEN_FILESYSTEM_PATH', async () => {
    const user = userEvent.setup();
    let lastBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/v1/devices/import' && init?.method === 'POST') {
          lastBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          if ('server_file_path' in lastBody) {
            return new Response(
              JSON.stringify({
                error_code: 'FORBIDDEN_FILESYSTEM_PATH',
                message: 'Server filesystem path import is disabled by policy.',
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({
              imported_count: 1,
              devices: [
                {
                  device_id: 'r1',
                  target: '10.0.0.1:830',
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
              ],
              skipped: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    renderImportModal();

    // Switch to Server Path tab and trigger policy error
    await user.click(screen.getByRole('tab', { name: /load from server path/i }));
    await user.click(screen.getByRole('button', { name: /^import devices$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/NETMGMT_ALLOW_CLIENT_PATHS=false/i);

    // Click "Switch to File Upload" recovery action
    await user.click(
      screen.getByRole('button', { name: /switch to file upload/i }),
    );
    const textarea = screen.getByLabelText(/device config content/i);
    await user.type(
      textarea,
      'devices:\n  r1:\n    target: 10.0.0.1:830\n    protocol: netconf',
    );
    await user.click(screen.getByRole('button', { name: /^import devices$/i }));

    await waitFor(() => {
      expect(screen.getByText(/imported 1 device/i)).toBeInTheDocument();
    });
    expect(lastBody).toMatchObject({
      filename: 'testing_env.json',
      replace_existing: false,
    });
  });
});
