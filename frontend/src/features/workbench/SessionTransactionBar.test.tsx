import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DeviceProfileResponseSchema,
  SessionInfoResponseSchema,
} from '../../api/types';
import { SessionTransactionBar } from './SessionTransactionBar';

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

describe('SessionTransactionBar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('displays live TTL countdown, lock status, uncommitted badge, and dispatches candidate actions', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-12T00:00:00Z'));
    const expiresAt = Date.now() / 1000 + 120;

    const activeSession: SessionInfoResponseSchema = {
      session_id: 'sess-abcdef123456',
      device_id: 'ocnos-pe-01',
      target: '172.20.20.5:830',
      protocol: 'netconf',
      owner_id: 'admin',
      state: 'active',
      created_at: expiresAt - 300,
      last_activity: expiresAt - 120,
      expires_at: expiresAt,
      in_use: false,
      locked_datastores: ['candidate'],
      has_uncommitted_changes: true,
    };

    const onSessionAction = vi.fn().mockResolvedValue(undefined);
    const onCloseSession = vi.fn().mockResolvedValue(undefined);
    const onClearConflict = vi.fn();

    render(
      <SessionTransactionBar
        protocol="netconf"
        onChangeProtocol={vi.fn()}
        devices={DEVICES}
        selectedTargetId="ocnos-pe-01"
        onSelectTarget={vi.fn()}
        activeSession={activeSession}
        isBusy={false}
        conflictError="Candidate datastore lock held by another session"
        onOpenSession={vi.fn()}
        onCloseSession={onCloseSession}
        onSessionAction={onSessionAction}
        onClearConflict={onClearConflict}
      />,
    );

    expect(screen.getByTestId('session-status-badge')).toHaveTextContent(
      'LOCKED: candidate• 120s TTL',
    );
    expect(screen.getByText('uncommitted')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Candidate datastore lock held by another session',
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId('session-status-badge')).toHaveTextContent(
      '115s TTL',
    );

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: /lock candidate/i }));
    await user.click(screen.getByRole('button', { name: /^validate$/i }));
    await user.click(screen.getByRole('button', { name: /^commit$/i }));
    await user.click(screen.getByRole('button', { name: /^discard$/i }));
    await user.click(screen.getByRole('button', { name: /^unlock$/i }));
    await user.click(screen.getByRole('button', { name: /close session/i }));

    expect(onSessionAction.mock.calls.map((c) => c[0])).toEqual([
      'lock',
      'validate',
      'commit',
      'discard_changes',
      'unlock',
    ]);
    expect(onCloseSession).toHaveBeenCalledTimes(1);
  });

  it('shows Open Session button when NETCONF has no active session and switches protocol', async () => {
    const user = userEvent.setup();
    const onChangeProtocol = vi.fn();
    const onOpenSession = vi.fn().mockResolvedValue(undefined);

    render(
      <SessionTransactionBar
        protocol="netconf"
        onChangeProtocol={onChangeProtocol}
        devices={DEVICES}
        selectedTargetId="ocnos-pe-01"
        onSelectTarget={vi.fn()}
        activeSession={null}
        isBusy={false}
        conflictError={null}
        onOpenSession={onOpenSession}
        onCloseSession={vi.fn()}
        onSessionAction={vi.fn()}
        onClearConflict={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /open session/i }));
    expect(onOpenSession).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'gNMI' }));
    expect(onChangeProtocol).toHaveBeenCalledWith('gnmi');
  });

  it('omits legacy grpc.Channel message in gNMI mode and supports Inspect YANG Profile', async () => {
    const user = userEvent.setup();
    const onInspect = vi.fn();

    render(
      <SessionTransactionBar
        protocol="gnmi"
        onChangeProtocol={vi.fn()}
        devices={DEVICES}
        selectedTargetId="srlinux-spine-01"
        onSelectTarget={vi.fn()}
        activeSession={null}
        isBusy={false}
        conflictError={null}
        onOpenSession={vi.fn()}
        onCloseSession={vi.fn()}
        onSessionAction={vi.fn()}
        onClearConflict={vi.fn()}
        schemaProfiles={[
          {
            profile_id: 'dir:srlinux',
            display_name: 'srlinux',
            source_kind: 'directory',
            content_id: null,
            module_count: 5,
            created_at: null,
            updated_at: null,
          },
        ]}
        selectedSchemaProfileId="dir:srlinux"
        onSelectSchemaProfile={vi.fn()}
        onInspectSchemaProfile={onInspect}
      />,
    );

    expect(
      screen.queryByText(/Single persistent/i),
    ).not.toBeInTheDocument();

    const inspectBtn = screen.getByRole('button', {
      name: /inspect yang profile/i,
    });
    expect(inspectBtn).toBeEnabled();
    await user.click(inspectBtn);
    expect(onInspect).toHaveBeenCalledTimes(1);
  });
});
