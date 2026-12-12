import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, Server, ShieldAlert, X } from 'lucide-react';
import { ApiError } from '../../api/client';
import { useRegisterDevice } from '../../api/devices';
import type {
  AdhocEndpointSchema,
  DeviceProfileResponseSchema,
  ProtocolLiteral,
} from '../../api/types';
import { useOptionalToast } from '../../components/ToastProvider';

export interface RegisterDeviceModalProps {
  open: boolean;
  onClose: () => void;
  onRegistered?: (device: DeviceProfileResponseSchema) => void;
}

export function RegisterDeviceModal({
  open,
  onClose,
  onRegistered,
}: RegisterDeviceModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const deviceIdInputId = useId();
  const targetInputId = useId();
  const protoInputId = useId();
  const userInputId = useId();
  const passInputId = useId();

  const toast = useOptionalToast();
  const registerMutation = useRegisterDevice();

  const [deviceId, setDeviceId] = useState('');
  const [target, setTarget] = useState('');
  const [protocol, setProtocol] = useState<ProtocolLiteral>('gnmi');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [skipVerify, setSkipVerify] = useState(false);
  const [insecure, setInsecure] = useState(false);
  const [gnmiUseTunnel, setGnmiUseTunnel] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [tlsCa, setTlsCa] = useState('');
  const [tlsCert, setTlsCert] = useState('');
  const [tlsKey, setTlsKey] = useState('');
  const [tlsServerName, setTlsServerName] = useState('');
  const [tlsVersion, setTlsVersion] = useState('');
  const [sshKey, setSshKey] = useState('');
  const [gnmiTargetName, setGnmiTargetName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isPathPolicyError, setIsPathPolicyError] = useState(false);

  const resetForm = () => {
    setDeviceId('');
    setTarget('');
    setProtocol('gnmi');
    setUsername('');
    setPassword('');
    setSkipVerify(false);
    setInsecure(false);
    setGnmiUseTunnel(false);
    setShowAdvanced(false);
    setTlsCa('');
    setTlsCert('');
    setTlsKey('');
    setTlsServerName('');
    setTlsVersion('');
    setSshKey('');
    setGnmiTargetName('');
    setFormError(null);
    setIsPathPolicyError(false);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setFormError(null);
      setIsPathPolicyError(false);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    setPassword('');
    onClose();
  };

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (open) {
      handleClose();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setIsPathPolicyError(false);

    const trimmedId = deviceId.trim();
    const trimmedTarget = target.trim();
    if (!trimmedId || !trimmedTarget) {
      setFormError('Both Device ID and Target (host:port) are required.');
      return;
    }

    const endpoint: AdhocEndpointSchema = {
      target: trimmedTarget,
      protocol,
      skip_verify: skipVerify,
      insecure: protocol === 'gnmi' ? insecure : false,
      gnmi_use_tunnel: protocol === 'gnmi' ? gnmiUseTunnel : false,
    };

    if (username.trim()) endpoint.username = username.trim();
    if (password) endpoint.password = password;
    if (tlsCa.trim()) endpoint.tls_ca = tlsCa.trim();
    if (tlsCert.trim()) endpoint.tls_cert = tlsCert.trim();
    if (tlsKey.trim()) endpoint.tls_key = tlsKey.trim();
    if (tlsServerName.trim()) endpoint.tls_server_name = tlsServerName.trim();
    if (tlsVersion.trim()) endpoint.tls_version = tlsVersion.trim();
    if (protocol === 'netconf' && sshKey.trim()) endpoint.ssh_key = sshKey.trim();
    if (protocol === 'gnmi' && gnmiTargetName.trim()) {
      endpoint.gnmi_target_name = gnmiTargetName.trim();
    }

    try {
      const created = await registerMutation.mutateAsync({
        device_id: trimmedId,
        endpoint,
      });
      toast?.showToast(
        'Device Registered',
        `Added ${created.device_id} (${created.protocol.toUpperCase()}) at ${created.target}.`,
        'success',
      );
      resetForm();
      onRegistered?.(created);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
        setIsPathPolicyError(err.errorCode === 'FORBIDDEN_FILESYSTEM_PATH');
        toast?.showToast('Registration Failed', err.message, 'error');
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to register device.';
        setFormError(msg);
        toast?.showToast('Registration Failed', msg, 'error');
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-lg rounded-2xl bg-surface dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-2xl p-0 backdrop:bg-slate-950/70 backdrop:backdrop-blur-sm"
    >
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Server
            className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0"
            aria-hidden="true"
          />
          <h1 id={titleId} className="text-sm font-bold truncate">
            Register Target Device
          </h1>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close Register Device Modal"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 space-y-3.5 max-h-[82vh] overflow-y-auto">
        {formError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs space-y-1"
          >
            <div className="flex items-start gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
            {isPathPolicyError && (
              <p className="text-[11px] pl-6 text-rose-600 dark:text-rose-200">
                Server security policy disables client filesystem paths (
                <code>NETMGMT_ALLOW_CLIENT_PATHS=false</code>). Clear certificate /
                SSH key path fields or use password auth with{' '}
                <code>skip_verify</code> / <code>insecure</code>.
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor={deviceIdInputId}
            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
          >
            Device ID
          </label>
          <input
            id={deviceIdInputId}
            required
            autoFocus
            type="text"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            placeholder="e.g. srlinux-leaf-03"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={targetInputId}
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
            >
              Target (<code>host:port</code>)
            </label>
            <input
              id={targetInputId}
              required
              type="text"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="172.20.20.2:57400"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>
          <div>
            <label
              htmlFor={protoInputId}
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
            >
              Protocol
            </label>
            <select
              id={protoInputId}
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as ProtocolLiteral)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
            >
              <option value="gnmi">gNMI (gRPC / TLS)</option>
              <option value="netconf">NETCONF (SSH / TLS)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor={userInputId}
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
            >
              Username
            </label>
            <input
              id={userInputId}
              type="text"
              autoComplete="off"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>
          <div>
            <label
              htmlFor={passInputId}
              className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
            >
              Password
            </label>
            <input
              id={passInputId}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Submitted once, never cached"
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={skipVerify}
              onChange={(e) => setSkipVerify(e.target.checked)}
              className="rounded accent-cyan-600"
            />
            <span>Skip TLS Verify</span>
          </label>
          {protocol === 'gnmi' && (
            <>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={insecure}
                  onChange={(e) => setInsecure(e.target.checked)}
                  className="rounded accent-cyan-600"
                />
                <span>Insecure gRPC</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gnmiUseTunnel}
                  onChange={(e) => setGnmiUseTunnel(e.target.checked)}
                  className="rounded accent-cyan-600"
                />
                <span>gNMI Tunnel</span>
              </label>
            </>
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-2">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400"
          >
            {showAdvanced ? (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Advanced TLS / SSH Options</span>
          </button>

          {showAdvanced && (
            <div className="mt-3 space-y-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Server filesystem path options require{' '}
                <code>NETMGMT_ALLOW_CLIENT_PATHS=true</code> on the FastAPI host.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    TLS CA Path (<code>tls_ca</code>)
                  </label>
                  <input
                    type="text"
                    value={tlsCa}
                    onChange={(e) => setTlsCa(e.target.value)}
                    placeholder="/etc/ssl/ca.crt"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    TLS Server Name (<code>tls_server_name</code>)
                  </label>
                  <input
                    type="text"
                    value={tlsServerName}
                    onChange={(e) => setTlsServerName(e.target.value)}
                    placeholder="override SNI"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    TLS Client Cert (<code>tls_cert</code>)
                  </label>
                  <input
                    type="text"
                    value={tlsCert}
                    onChange={(e) => setTlsCert(e.target.value)}
                    placeholder="/etc/ssl/client.crt"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    TLS Client Key (<code>tls_key</code>)
                  </label>
                  <input
                    type="text"
                    value={tlsKey}
                    onChange={(e) => setTlsKey(e.target.value)}
                    placeholder="/etc/ssl/client.key"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    TLS Version (<code>tls_version</code>)
                  </label>
                  <input
                    type="text"
                    value={tlsVersion}
                    onChange={(e) => setTlsVersion(e.target.value)}
                    placeholder="1.3"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
                {protocol === 'netconf' ? (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      SSH Private Key (<code>ssh_key</code>)
                    </label>
                    <input
                      type="text"
                      value={sshKey}
                      onChange={(e) => setSshKey(e.target.value)}
                      placeholder="/home/user/.ssh/id_ed25519"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      gNMI Target Name (<code>gnmi_target_name</code>)
                    </label>
                    <input
                      type="text"
                      value={gnmiTargetName}
                      onChange={(e) => setGnmiTargetName(e.target.value)}
                      placeholder="optional gNMI prefix target"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={registerMutation.isPending}
            className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            {registerMutation.isPending ? 'Saving...' : 'Save Device'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
