import { useMemo, useState } from 'react';
import { KeyRound, Plus, Server, Upload } from 'lucide-react';
import { ApiError } from '../../api/client';
import { useDeleteDevice, useDevices } from '../../api/devices';
import { useExecuteOperation } from '../../api/operations';
import { useStatsSnapshot } from '../../api/stats';
import type {
  DeviceProfileResponseSchema,
  OperationStepSchema,
  ProtocolLiteral,
} from '../../api/types';
import { useOptionalToast } from '../../components/ToastProvider';
import { AuditLogTable } from './AuditLogTable';
import { DeviceCard } from './DeviceCard';
import { ImportDevicesModal } from './ImportDevicesModal';
import { KpiStrip } from './KpiStrip';
import { RegisterDeviceModal } from './RegisterDeviceModal';
import {
  buildBoundedJsonPreview,
  formatTimeStampNow,
  summarizeStepResults,
  useDeviceObservations,
  useSessionAuditLog,
  type AuditLogEntry,
} from './sessionStore';

export interface OverviewPageProps {
  onOpenWorkbench: (device: DeviceProfileResponseSchema) => void;
  onReplayAudit: (entry: AuditLogEntry) => void;
  onOpenConnectionSettings: () => void;
  onGatherYang?: (device: DeviceProfileResponseSchema) => void;
}

export function OverviewPage({
  onOpenWorkbench,
  onReplayAudit,
  onOpenConnectionSettings,
  onGatherYang,
}: OverviewPageProps) {
  const toast = useOptionalToast();
  const [protoFilter, setProtoFilter] = useState<'all' | ProtocolLiteral>('all');
  const [pollIntervalMs, setPollIntervalMs] = useState<number | false>(15000);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [testingDeviceId, setTestingDeviceId] = useState<string | null>(null);
  const [deletingDeviceId, setDeletingDeviceId] = useState<string | null>(null);

  const devicesQuery = useDevices();
  const statsQuery = useStatsSnapshot(undefined, { refetchInterval: pollIntervalMs });
  const executeMutation = useExecuteOperation();
  const deleteMutation = useDeleteDevice();

  const { entries: auditEntries, appendEntry, clearEntries } = useSessionAuditLog();
  const { observations, recordObservation, clearObservation } = useDeviceObservations();

  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const filteredDevices = useMemo(() => {
    if (protoFilter === 'all') return devices;
    return devices.filter((d) => d.protocol.toLowerCase() === protoFilter);
  }, [devices, protoFilter]);

  const queryError = devicesQuery.error ?? statsQuery.error;
  const isAuthError =
    queryError instanceof ApiError && queryError.category === 'auth';

  const handleRefresh = () => {
    void devicesQuery.refetch();
    void statsQuery.refetch();
  };

  const handleTestCaps = async (device: DeviceProfileResponseSchema) => {
    const proto = (
      device.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi'
    ) as ProtocolLiteral;
    const steps: OperationStepSchema[] = [{ op_type: 'capability' }];
    const startedAt = performance.now();
    setTestingDeviceId(device.device_id);

    try {
      const result = await executeMutation.mutateAsync({
        device_id: device.device_id,
        protocol: proto,
        operations: steps,
      });
      const rtt = Math.round(
        result.execution_time_ms > 0
          ? result.execution_time_ms
          : performance.now() - startedAt,
      );

      recordObservation(device.device_id, {
        status: result.success ? (rtt > 100 ? 'degraded' : 'healthy') : 'error',
        latencyMs: rtt,
        checkedAt: Date.now(),
      });

      appendEntry({
        id: `cap-${device.device_id}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: device.device_id,
        target: device.target,
        protocol: proto,
        summary: 'capability',
        status: result.success ? 'OK' : 'ERROR',
        latencyMs: rtt,
        errorMessage: result.error_summary,
        errorCode: result.error_code,
        source: 'test_caps',
        stepResults: summarizeStepResults(result.results),
        responsePreview: buildBoundedJsonPreview(result, 16384),
        executionStats: result.stats,
        steps,
      });

      if (result.success) {
        toast?.showToast(
          `Capabilities OK (${proto.toUpperCase()})`,
          `${device.device_id} responded in ${rtt} ms.`,
          'success',
        );
      } else {
        toast?.showToast(
          `Capabilities Failed (${proto.toUpperCase()})`,
          result.error_summary ?? `${device.device_id} returned an RPC error.`,
          'error',
        );
      }
    } catch (err) {
      const rtt = Math.round(performance.now() - startedAt);
      const message =
        err instanceof Error ? err.message : 'Capability check failed.';

      recordObservation(device.device_id, {
        status: 'error',
        latencyMs: rtt,
        checkedAt: Date.now(),
      });

      appendEntry({
        id: `cap-err-${device.device_id}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: device.device_id,
        target: device.target,
        protocol: proto,
        summary: 'capability',
        status: 'ERROR',
        latencyMs: rtt,
        errorMessage: message,
        errorCode: err instanceof ApiError ? err.errorCode : null,
        source: 'test_caps',
        responsePreview:
          err instanceof ApiError
            ? buildBoundedJsonPreview(
                {
                  status: err.status,
                  error_code: err.errorCode,
                  message: err.message,
                  target: err.target,
                },
                4096,
              )
            : null,
        steps,
      });

      toast?.showToast('Capability Check Failed', message, 'error');
    } finally {
      setTestingDeviceId(null);
    }
  };

  const handleDelete = async (deviceId: string) => {
    setDeletingDeviceId(deviceId);
    try {
      await deleteMutation.mutateAsync(deviceId);
      clearObservation(deviceId);
      toast?.showToast(
        'Device Unregistered',
        `Removed '${deviceId}' from device catalog.`,
        'info',
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : `Failed to remove '${deviceId}'.`;
      toast?.showToast('Delete Failed', message, 'error');
    } finally {
      setDeletingDeviceId(null);
    }
  };

  return (
    <section aria-label="Overview & Device Inventory" className="space-y-6">
      {isAuthError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-amber-700 dark:text-amber-300">
              Backend Authentication Required ({queryError.errorCode})
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              {queryError.message}. Configure an API key in Connection Settings
              or start FastAPI with <code>NETMGMT_AUTH_ENABLED=false</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenConnectionSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open Auth Settings</span>
          </button>
        </div>
      )}

      <KpiStrip
        devices={devices}
        stats={statsQuery.data}
        observations={observations}
        isLoading={devicesQuery.isFetching || statsQuery.isFetching}
        pollIntervalMs={pollIntervalMs}
        onChangePollInterval={setPollIntervalMs}
        onRefresh={handleRefresh}
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold">Target Device Profiles</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Managed via <code>GET /api/v1/devices</code> with credential-redacted
              profiles
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="device-proto-filter" className="sr-only">
              Filter devices by protocol
            </label>
            <select
              id="device-proto-filter"
              value={protoFilter}
              onChange={(e) =>
                setProtoFilter(e.target.value as 'all' | ProtocolLiteral)
              }
              className="px-3 py-1.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium focus:outline-none"
            >
              <option value="all">All Protocols</option>
              <option value="gnmi">gNMI Only</option>
              <option value="netconf">NETCONF Only</option>
            </select>
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-semibold transition-colors"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Import Config</span>
            </button>
            <button
              type="button"
              onClick={() => setRegisterModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Register Device</span>
            </button>
          </div>
        </div>

        {devicesQuery.isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-44 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : filteredDevices.length === 0 ? (
          <div className="p-8 rounded-2xl bg-surface dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
            <Server
              className="w-6 h-6 mx-auto text-slate-400"
              aria-hidden="true"
            />
            <div className="text-xs font-semibold">
              {devices.length === 0
                ? 'No devices registered yet'
                : `No ${protoFilter.toUpperCase()} devices registered`}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {devices.length === 0
                ? 'Register a gNMI or NETCONF target to run capabilities checks and pipelines.'
                : 'Switch the protocol filter or register a new target.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {filteredDevices.map((device) => (
              <DeviceCard
                key={device.device_id}
                device={device}
                observation={observations[device.device_id]}
                isTestingCaps={testingDeviceId === device.device_id}
                isDeleting={deletingDeviceId === device.device_id}
                onTestCaps={handleTestCaps}
                onOpenWorkbench={onOpenWorkbench}
                onGatherYang={onGatherYang}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      <AuditLogTable
        entries={auditEntries}
        onReplay={onReplayAudit}
        onClear={clearEntries}
      />

      <RegisterDeviceModal
        open={registerModalOpen}
        onClose={() => setRegisterModalOpen(false)}
      />

      <ImportDevicesModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
      />
    </section>
  );
}
