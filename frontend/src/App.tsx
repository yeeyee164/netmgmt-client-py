import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AppShell,
  type BackendStatus,
  type TargetOption,
  type ViewId,
} from './components/AppShell';
import { ConnectionSettingsModal } from './components/ConnectionSettingsModal';
import { OverviewPage } from './features/devices/OverviewPage';
import type { AuditLogEntry } from './features/devices/sessionStore';
import { SchemaExplorerPage } from './features/schemas/SchemaExplorerPage';
import { TelemetryStudioPage } from './features/telemetry/TelemetryStudioPage';
import {
  WorkbenchPage,
  type QueuedWorkbenchPayload,
} from './features/workbench/WorkbenchPage';
import { fetchReadiness } from './api/client';
import { useDevices } from './api/devices';
import { useStatsSnapshot } from './api/stats';
import type {
  DeviceProfileResponseSchema,
  ProtocolLiteral,
} from './api/types';

const VALID_VIEWS: readonly ViewId[] = [
  'overview',
  'workbench',
  'schemas',
  'telemetry',
];

function parseHashView(): ViewId {
  if (typeof window === 'undefined') return 'overview';
  const raw = window.location.hash.replace(/^#/, '').trim();
  return (VALID_VIEWS as readonly string[]).includes(raw)
    ? (raw as ViewId)
    : 'overview';
}

export function App() {
  const queryClient = useQueryClient();
  const [activeView, setActiveView] = useState<ViewId>(() => parseHashView());
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('checking');
  const [connectionModalOpen, setConnectionModalOpen] = useState(false);
  const [queuedWorkbench, setQueuedWorkbench] =
    useState<QueuedWorkbenchPayload | null>(null);
  const [queuedTelemetryPath, setQueuedTelemetryPath] = useState<string | null>(
    null,
  );
  const [queuedSchemaProfileId, setQueuedSchemaProfileId] = useState<string | null>(
    null,
  );
  const [queuedGatherDeviceId, setQueuedGatherDeviceId] = useState<string | null>(
    null,
  );

  const devicesQuery = useDevices();
  const statsQuery = useStatsSnapshot();

  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const targetOptions: TargetOption[] = useMemo(
    () =>
      devices.map((d) => ({
        id: d.device_id,
        protocol: (d.protocol.toLowerCase() === 'netconf'
          ? 'netconf'
          : 'gnmi') as ProtocolLiteral,
      })),
    [devices],
  );

  useEffect(() => {
    if (targetOptions.length === 0) {
      if (selectedTargetId !== '') setSelectedTargetId('');
      return;
    }
    const exists = targetOptions.some((t) => t.id === selectedTargetId);
    if (!exists) {
      setSelectedTargetId(targetOptions[0].id);
    }
  }, [targetOptions, selectedTargetId]);

  useEffect(() => {
    const onHashChange = () => {
      setActiveView(parseHashView());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const checkReadiness = useCallback(async (signal?: AbortSignal) => {
    try {
      const readiness = await fetchReadiness();
      if (signal?.aborted) return;
      setBackendStatus(readiness.ready ? 'connected' : 'offline');
    } catch {
      if (signal?.aborted) return;
      setBackendStatus('offline');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkReadiness(controller.signal);
    return () => {
      controller.abort();
    };
  }, [checkReadiness]);

  const handleAuthSaved = () => {
    void queryClient.invalidateQueries();
    setBackendStatus('checking');
    void checkReadiness();
  };

  const handleSelectView = useCallback((view: ViewId) => {
    setActiveView(view);
    if (typeof window !== 'undefined' && window.location.hash !== `#${view}`) {
      window.location.hash = view;
    }
  }, []);

  const handleOpenDeviceInWorkbench = (device: DeviceProfileResponseSchema) => {
    const proto = (
      device.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi'
    ) as ProtocolLiteral;
    setSelectedTargetId(device.device_id);
    setQueuedWorkbench({
      deviceId: device.device_id,
      protocol: proto,
      steps: [{ op_type: 'capability' }],
      summary: `Selected ${device.device_id} (${proto.toUpperCase()})`,
    });
    handleSelectView('workbench');
  };

  const handleReplayAudit = (entry: AuditLogEntry) => {
    setSelectedTargetId(entry.deviceId);
    setQueuedWorkbench({
      deviceId: entry.deviceId,
      protocol: entry.protocol,
      steps: entry.steps,
      summary: `Replayed: ${entry.summary}`,
    });
    handleSelectView('workbench');
  };

  const handleConsumedQueuedWorkbench = useCallback(() => {
    setQueuedWorkbench(null);
  }, []);

  const handleConsumedTelemetryPath = useCallback(() => {
    setQueuedTelemetryPath(null);
  }, []);

  const handleConsumedSchemaProfileId = useCallback(() => {
    setQueuedSchemaProfileId(null);
  }, []);

  const handleConsumedGatherDeviceId = useCallback(() => {
    setQueuedGatherDeviceId(null);
  }, []);

  const handleGatherYangFromDevice = useCallback(
    (device: DeviceProfileResponseSchema) => {
      setSelectedTargetId(device.device_id);
      setQueuedGatherDeviceId(device.device_id);
      handleSelectView('schemas');
    },
    [handleSelectView],
  );

  const handleOpenSchemaProfileInExplorer = useCallback(
    (profileId: string) => {
      setQueuedSchemaProfileId(profileId);
      handleSelectView('schemas');
    },
    [handleSelectView],
  );

  const selectedTargetProtocol: ProtocolLiteral = useMemo(() => {
    const matched = targetOptions.find((t) => t.id === selectedTargetId);
    return matched?.protocol ?? 'gnmi';
  }, [targetOptions, selectedTargetId]);

  const handleSendGetFromSchema = (path: string) => {
    setQueuedWorkbench({
      deviceId: selectedTargetId,
      protocol: selectedTargetProtocol,
      steps: [{ op_type: 'get', paths: [path] }],
      summary: `GET ${path}`,
    });
    handleSelectView('workbench');
  };

  const handleSendSetFromSchema = (
    path: string,
    value: string,
    valueType: string | null,
  ) => {
    setQueuedWorkbench({
      deviceId: selectedTargetId,
      protocol: selectedTargetProtocol,
      steps: [
        selectedTargetProtocol === 'netconf'
          ? {
              op_type: 'edit_config',
              datastore: 'candidate',
              options: { default_operation: 'merge', commit: false },
            }
          : {
              op_type: 'set',
              changes: [
                {
                  path,
                  operation: 'merge',
                  value,
                  ...(valueType ? { value_type: valueType } : {}),
                },
              ],
              options: { encoding: 'json_ietf' },
            },
      ],
      summary: `SET ${path}`,
    });
    handleSelectView('workbench');
  };

  const handleSubscribeFromSchema = (path: string) => {
    setQueuedTelemetryPath(path);
    handleSelectView('telemetry');
  };

  return (
    <>
      <AppShell
        activeView={activeView}
        onSelectView={handleSelectView}
        targets={targetOptions}
        selectedTargetId={selectedTargetId}
        onSelectTarget={setSelectedTargetId}
        backendStatus={backendStatus}
        deviceCount={devices.length}
        activeLocksCount={statsQuery.data?.sessions.datastore_locks_active ?? 0}
        activeStreamsCount={statsQuery.data?.subscriptions_active ?? 0}
        onOpenConnectionSettings={() => setConnectionModalOpen(true)}
      >
        {activeView === 'overview' ? (
          <OverviewPage
            onOpenWorkbench={handleOpenDeviceInWorkbench}
            onReplayAudit={handleReplayAudit}
            onOpenConnectionSettings={() => setConnectionModalOpen(true)}
            onGatherYang={handleGatherYangFromDevice}
          />
        ) : activeView === 'workbench' ? (
          <WorkbenchPage
            devices={devices}
            selectedTargetId={selectedTargetId}
            onSelectTarget={setSelectedTargetId}
            queuedWorkbench={queuedWorkbench}
            onConsumedQueuedWorkbench={handleConsumedQueuedWorkbench}
            onOpenSchemaProfile={handleOpenSchemaProfileInExplorer}
          />
        ) : activeView === 'schemas' ? (
          <SchemaExplorerPage
            selectedTargetId={selectedTargetId}
            devices={devices}
            queuedProfileId={queuedSchemaProfileId}
            onConsumedQueuedProfileId={handleConsumedSchemaProfileId}
            queuedGatherDeviceId={queuedGatherDeviceId}
            onConsumedGatherDeviceId={handleConsumedGatherDeviceId}
            onSendGet={handleSendGetFromSchema}
            onSendSet={handleSendSetFromSchema}
            onSubscribe={handleSubscribeFromSchema}
          />
        ) : (
          <TelemetryStudioPage
            devices={devices}
            selectedTargetId={selectedTargetId}
            onSelectTarget={setSelectedTargetId}
            queuedTelemetryPath={queuedTelemetryPath}
            onConsumedTelemetryPath={handleConsumedTelemetryPath}
          />
        )}
      </AppShell>

      <ConnectionSettingsModal
        open={connectionModalOpen}
        onClose={() => setConnectionModalOpen(false)}
        onSaved={handleAuthSaved}
      />
    </>
  );
}

export default App;
