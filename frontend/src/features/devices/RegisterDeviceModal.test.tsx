import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ToastProvider';
import { RegisterDeviceModal } from './RegisterDeviceModal';

function renderModal(onClose = vi.fn(), onRegistered = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return {
    onClose,
    onRegistered,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <RegisterDeviceModal
            open={true}
            onClose={onClose}
            onRegistered={onRegistered}
          />
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('RegisterDeviceModal', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('submits DeviceRegisterRequestSchema to POST /api/v1/devices and never stores secrets', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          device_id: sent.device_id,
          target: '172.20.20.9:57400',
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
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { onClose, onRegistered } = renderModal();

    await user.type(screen.getByLabelText(/^device id/i), 'srlinux-leaf-03');
    await user.type(screen.getByLabelText(/^target/i), '172.20.20.9:57400');
    await user.type(screen.getByLabelText(/username/i), 'admin');
    await user.type(screen.getByLabelText(/password/i), 'SuperSecret123!');
    await user.click(screen.getByLabelText(/skip tls verify/i));
    await user.click(screen.getByRole('button', { name: /save device/i }));

    await waitFor(() => {
      expect(onRegistered).toHaveBeenCalledTimes(1);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/devices');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      device_id: 'srlinux-leaf-03',
      endpoint: {
        target: '172.20.20.9:57400',
        protocol: 'gnmi',
        username: 'admin',
        password: 'SuperSecret123!',
        skip_verify: true,
        insecure: false,
        gnmi_use_tunnel: false,
      },
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('displays actionable guidance on 400 FORBIDDEN_FILESYSTEM_PATH', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error_code: 'FORBIDDEN_FILESYSTEM_PATH',
            message:
              'Client-supplied certificate or SSH key filesystem paths are not permitted by server security policy.',
            target: null,
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    renderModal();

    await user.type(screen.getByLabelText(/^device id/i), 'ocnos-1');
    await user.type(screen.getByLabelText(/^target/i), '10.0.0.5:830');
    await user.selectOptions(screen.getByLabelText(/protocol/i), 'netconf');
    await user.click(
      screen.getByRole('button', { name: /advanced tls \/ ssh options/i }),
    );
    await user.type(
      screen.getByPlaceholderText('/home/user/.ssh/id_ed25519'),
      '/root/.ssh/id_ed25519',
    );
    await user.click(screen.getByRole('button', { name: /save device/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/NETMGMT_ALLOW_CLIENT_PATHS=false/i);
  });
});
