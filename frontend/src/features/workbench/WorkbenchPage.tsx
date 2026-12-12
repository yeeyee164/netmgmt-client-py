import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { useExecuteOperation } from '../../api/operations';
import {
  useCloseSession,
  useCreateSession,
  useExecuteSessionOperations,
  useSessions,
} from '../../api/sessions';
import type {
  DeviceProfileResponseSchema,
  ExecutionResultSchema,
  OperationStepSchema,
  ProtocolLiteral,
  SessionInfoResponseSchema,
} from '../../api/types';
import { useOptionalToast } from '../../components/ToastProvider';
import {
  appendAuditLogEntry,
  formatTimeStampNow,
} from '../devices/sessionStore';
import {
  ManifestInspector,
  type BuilderTabId,
} from './ManifestInspector';
import { SavedPipelinesSidebar } from './PipelineBuilder';
import {
  ResponseInspector,
  type ResponseStatusKind,
} from './ResponseInspector';
import {
  SessionTransactionBar,
  type SessionQuickAction,
} from './SessionTransactionBar';
import {
  buildExecutionRequest,
  buildSessionExecutionRequest,
  exportCliYamlManifest,
} from './manifest';
import {
  PIPELINE_PRESETS,
  createDefaultStep,
  isStepAllowedForProtocol,
  type PipelinePreset,
} from './presets';

export interface QueuedWorkbenchPayload {
  deviceId: string;
  protocol: ProtocolLiteral;
  steps: OperationStepSchema[];
  summary: string;
}

export interface WorkbenchPageProps {
  devices: DeviceProfileResponseSchema[];
  selectedTargetId: string;
  onSelectTarget: (deviceId: string) => void;
  queuedWorkbench: QueuedWorkbenchPayload | null;
  onConsumedQueuedWorkbench: () => void;
}

const IDLE_RESPONSE_TEXT = JSON.stringify(
  {
    status: 'idle',
    message:
      "Select a saved pipeline or click 'Run Pipeline' to execute against FastAPI.",
  },
  null,
  2,
);

export function WorkbenchPage({
  devices,
  selectedTargetId,
  onSelectTarget,
  queuedWorkbench,
  onConsumedQueuedWorkbench,
}: WorkbenchPageProps) {
  const toast = useOptionalToast();
  const initialProto: ProtocolLiteral = useMemo(() => {
    const dev = devices.find((d) => d.device_id === selectedTargetId);
    return dev?.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi';
  }, [devices, selectedTargetId]);

  const [protocol, setProtocol] = useState<ProtocolLiteral>(initialProto);
  const [steps, setSteps] = useState<OperationStepSchema[]>(() =>
    structuredClone(
      (
        PIPELINE_PRESETS.find((p) => p.protocol === initialProto) ??
        PIPELINE_PRESETS[0]
      ).steps,
    ),
  );
  const [selectedStepIndex, setSelectedStepIndex] = useState(0);
  const [builderTab, setBuilderTab] = useState<BuilderTabId>('visual');

  const [responseStatusKind, setResponseStatusKind] =
    useState<ResponseStatusKind>('idle');
  const [responseStatusLabel, setResponseStatusLabel] = useState('IDLE');
  const [responseLatencyLabel, setResponseLatencyLabel] = useState<string | null>(
    null,
  );
  const [executionResult, setExecutionResult] =
    useState<ExecutionResultSchema | null>(null);
  const [responseOutputText, setResponseOutputText] = useState(IDLE_RESPONSE_TEXT);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const sessionsQuery = useSessions();
  const createSessionMutation = useCreateSession();
  const closeSessionMutation = useCloseSession();
  const executeSessionMutation = useExecuteSessionOperations();
  const executeOpMutation = useExecuteOperation();

  const selectedDevice = useMemo(
    () => devices.find((d) => d.device_id === selectedTargetId) ?? null,
    [devices, selectedTargetId],
  );

  // Sync protocol when target changes if target's registered protocol differs
  useEffect(() => {
    if (!selectedDevice || queuedWorkbench) return;
    const devProto: ProtocolLiteral =
      selectedDevice.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi';
    if (devProto !== protocol) {
      setProtocol(devProto);
      const compatible = steps.every((s) =>
        isStepAllowedForProtocol(s.op_type, devProto),
      );
      if (!compatible) {
        const preset =
          PIPELINE_PRESETS.find((p) => p.protocol === devProto) ??
          PIPELINE_PRESETS[0];
        setSteps(structuredClone(preset.steps));
        setSelectedStepIndex(0);
      }
    }
  }, [selectedDevice, queuedWorkbench]); // eslint-disable-line react-hooks/exhaustive-deps

  // Consume queued handoff from Overview / Replay / YANG Explorer
  useEffect(() => {
    if (!queuedWorkbench) return;
    setProtocol(queuedWorkbench.protocol);
    setSteps(structuredClone(queuedWorkbench.steps));
    setSelectedStepIndex(0);
    setBuilderTab('visual');
    setConflictError(null);
    onConsumedQueuedWorkbench();
  }, [queuedWorkbench, onConsumedQueuedWorkbench]);

  const activeSession: SessionInfoResponseSchema | null = useMemo(() => {
    const allSessions = sessionsQuery.data ?? [];
    if (!selectedTargetId || protocol !== 'netconf') return null;
    return (
      allSessions.find(
        (s) =>
          s.device_id === selectedTargetId &&
          s.protocol.toLowerCase() === 'netconf' &&
          s.state !== 'closed' &&
          s.state !== 'expired',
      ) ?? null
    );
  }, [sessionsQuery.data, selectedTargetId, protocol]);

  const handleChangeProtocol = useCallback(
    (nextProto: ProtocolLiteral) => {
      if (nextProto === protocol) return;
      setProtocol(nextProto);
      const compatible = steps.every((s) =>
        isStepAllowedForProtocol(s.op_type, nextProto),
      );
      if (!compatible) {
        const fallback =
          PIPELINE_PRESETS.find((p) => p.protocol === nextProto) ??
          PIPELINE_PRESETS[0];
        setSteps(structuredClone(fallback.steps));
        setSelectedStepIndex(0);
      }
      setConflictError(null);
      toast?.showToast(
        'Protocol Switched',
        `Workbench configured for ${nextProto.toUpperCase()} operations.`,
        'info',
      );
    },
    [protocol, steps, toast],
  );

  const handleLoadPreset = (preset: PipelinePreset) => {
    setProtocol(preset.protocol);
    setSteps(structuredClone(preset.steps));
    setSelectedStepIndex(0);
    setConflictError(null);
    toast?.showToast('Pipeline Loaded', `Loaded preset: ${preset.name}`, 'info');
  };

  const handleAddStep = (opType: string) => {
    const next = [...steps, createDefaultStep(opType, protocol)];
    setSteps(next);
    setSelectedStepIndex(next.length - 1);
  };

  const handleMoveStep = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= steps.length) return;
    const next = [...steps];
    [next[index], next[nextIdx]] = [next[nextIdx], next[index]];
    setSteps(next);
    setSelectedStepIndex(nextIdx);
  };

  const handleRemoveStep = (index: number) => {
    const next = steps.filter((_, idx) => idx !== index);
    setSteps(next);
    setSelectedStepIndex(Math.max(0, Math.min(selectedStepIndex, next.length - 1)));
  };

  const handleClearSteps = () => {
    setSteps([]);
    setSelectedStepIndex(0);
  };

  const handleChangeStep = (updated: OperationStepSchema) => {
    setSteps((prev) =>
      prev.map((s, idx) => (idx === selectedStepIndex ? updated : s)),
    );
  };

  const yamlText = useMemo(
    () =>
      exportCliYamlManifest({
        targetAddress: selectedDevice?.target ?? selectedTargetId ?? '127.0.0.1:57400',
        protocol,
        steps,
      }),
    [selectedDevice, selectedTargetId, protocol, steps],
  );

  const useSessionEndpoint = protocol === 'netconf' && activeSession !== null;
  const dtoPayload = useMemo(() => {
    if (useSessionEndpoint) {
      return buildSessionExecutionRequest({ protocol, steps });
    }
    return buildExecutionRequest({
      deviceId: selectedTargetId || 'unselected-device',
      protocol,
      steps,
    });
  }, [useSessionEndpoint, selectedTargetId, protocol, steps]);

  const dtoJsonText = useMemo(
    () => JSON.stringify(dtoPayload, null, 2),
    [dtoPayload],
  );

  const dtoEndpointLabel = useSessionEndpoint
    ? `POST /api/v1/sessions/${activeSession?.session_id}/operations (SessionExecutionRequestSchema)`
    : 'POST /api/v1/operations/execute (ExecutionRequestSchema)';

  const handleErrorDisplay = (err: unknown, contextLabel: string) => {
    if (err instanceof ApiError) {
      if (err.category === 'conflict') {
        setConflictError(err.message);
        setResponseStatusKind('conflict');
        setResponseStatusLabel('409 CONFLICT');
      } else if (err.category === 'validation') {
        setResponseStatusKind('validation_error');
        setResponseStatusLabel(`${err.status} ${err.errorCode}`);
      } else {
        setResponseStatusKind('error');
        setResponseStatusLabel(`${err.status || 'ERR'} ${err.errorCode}`);
      }
      setResponseLatencyLabel(null);
      setExecutionResult(null);
      setResponseOutputText(
        JSON.stringify(
          {
            status: err.status,
            error_code: err.errorCode,
            message: err.message,
            target: err.target,
          },
          null,
          2,
        ),
      );
      toast?.showToast(contextLabel, err.message, 'error');
    } else {
      const message = err instanceof Error ? err.message : String(err);
      setResponseStatusKind('error');
      setResponseStatusLabel('ERROR');
      setResponseLatencyLabel(null);
      setExecutionResult(null);
      setResponseOutputText(JSON.stringify({ error: message }, null, 2));
      toast?.showToast(contextLabel, message, 'error');
    }
  };

  const handleOpenSession = async () => {
    if (!selectedTargetId) return;
    setConflictError(null);
    try {
      const session = await createSessionMutation.mutateAsync({
        deviceId: selectedTargetId,
        payload: { protocol: 'netconf' },
      });
      toast?.showToast(
        'Logical Session Opened',
        `Opened NETCONF session ${session.session_id.slice(0, 8)} on ${selectedTargetId}.`,
        'success',
      );
    } catch (err) {
      handleErrorDisplay(err, 'Open Session Failed');
    }
  };

  const handleCloseSession = async () => {
    if (!activeSession) return;
    setConflictError(null);
    try {
      await closeSessionMutation.mutateAsync(activeSession.session_id);
      toast?.showToast(
        'Session Closed',
        `Closed NETCONF session ${activeSession.session_id.slice(0, 8)}.`,
        'info',
      );
    } catch (err) {
      handleErrorDisplay(err, 'Close Session Failed');
    }
  };

  const handleSessionAction = async (action: SessionQuickAction) => {
    if (!activeSession) return;
    setConflictError(null);
    const step: OperationStepSchema =
      action === 'validate'
        ? {
            op_type: 'validate',
            datastore: 'candidate',
            options: { source_datastore: 'candidate' },
          }
        : { op_type: action, datastore: 'candidate' };

    setResponseStatusKind('running');
    setResponseStatusLabel(`SESSION ${action.toUpperCase()}...`);
    try {
      const res = await executeSessionMutation.mutateAsync({
        sessionId: activeSession.session_id,
        payload: buildSessionExecutionRequest({
          protocol: 'netconf',
          steps: [step],
        }),
      });
      setExecutionResult(res);
      setResponseOutputText(JSON.stringify(res, null, 2));
      setResponseLatencyLabel(`${Math.round(res.execution_time_ms)} ms • 1 step`);
      setResponseStatusKind(res.success ? 'ok' : 'error');
      setResponseStatusLabel(res.success ? '200 OK' : res.error_code ?? 'ERR');

      toast?.showToast(
        res.success ? `Session ${action} OK` : `Session ${action} Failed`,
        res.success
          ? `Executed <${action}> inside session ${activeSession.session_id.slice(0, 8)}.`
          : res.error_summary ?? 'Session operation failed.',
        res.success ? 'success' : 'error',
      );
    } catch (err) {
      handleErrorDisplay(err, `Session ${action} Failed`);
    }
  };

  const [isValidating, setIsValidating] = useState(false);

  const handleValidateYang = async () => {
    if (!selectedTargetId || steps.length === 0) {
      toast?.showToast('No Target or Steps', 'Select a target device and add steps.', 'warning');
      return;
    }
    setConflictError(null);
    setIsValidating(true);
    setResponseStatusKind('running');
    setResponseStatusLabel('VALIDATING...');
    try {
      const res = useSessionEndpoint && activeSession
        ? await executeSessionMutation.mutateAsync({
            sessionId: activeSession.session_id,
            payload: buildSessionExecutionRequest({
              protocol,
              steps,
              validateOnly: true,
            }),
          })
        : await executeOpMutation.mutateAsync(
            buildExecutionRequest({
              deviceId: selectedTargetId,
              protocol,
              steps,
              validateOnly: true,
            }),
          );
      setExecutionResult(res);
      setResponseOutputText(JSON.stringify(res, null, 2));
      setResponseLatencyLabel(
        `${Math.round(res.execution_time_ms)} ms • ${res.results.length} step(s)`,
      );
      setResponseStatusKind(res.success ? 'validated' : 'validation_error');
      setResponseStatusLabel(res.success ? 'VALIDATED' : res.error_code ?? 'YANG_ERR');
      toast?.showToast(
        res.success ? 'Pre-Flight Validation Passed' : 'Pre-Flight Validation Failed',
        res.success
          ? `All ${steps.length} step(s) validated without device RPCs.`
          : res.error_summary ?? 'Schema/path validation failed.',
        res.success ? 'success' : 'error',
      );
    } catch (err) {
      handleErrorDisplay(err, 'Pre-Flight Validation Failed');
    } finally {
      setIsValidating(false);
    }
  };

  const handleExecutePipeline = async () => {
    if (!selectedTargetId || steps.length === 0) {
      toast?.showToast('No Target or Steps', 'Select a target device and add steps.', 'warning');
      return;
    }
    setConflictError(null);
    setResponseStatusKind('running');
    setResponseStatusLabel('RUNNING...');
    const startedAt = performance.now();

    try {
      const res =
        useSessionEndpoint && activeSession
          ? await executeSessionMutation.mutateAsync({
              sessionId: activeSession.session_id,
              payload: buildSessionExecutionRequest({ protocol, steps }),
            })
          : await executeOpMutation.mutateAsync(
              buildExecutionRequest({
                deviceId: selectedTargetId,
                protocol,
                steps,
              }),
            );

      const latency = Math.round(
        res.execution_time_ms > 0
          ? res.execution_time_ms
          : performance.now() - startedAt,
      );

      setExecutionResult(res);
      setResponseOutputText(JSON.stringify(res, null, 2));
      setResponseLatencyLabel(`${latency} ms • ${res.results.length} step(s)`);
      setResponseStatusKind(res.success ? 'ok' : 'error');
      setResponseStatusLabel(res.success ? '200 OK' : res.error_code ?? 'RPC_ERR');

      appendAuditLogEntry({
        id: `wb-${selectedTargetId}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: selectedTargetId,
        target: res.target || selectedDevice?.target || selectedTargetId,
        protocol,
        summary: steps.map((s) => s.op_type).join(' -> '),
        status: res.success ? 'OK' : 'ERROR',
        latencyMs: latency,
        errorMessage: res.error_summary,
        steps: structuredClone(steps),
      });

      toast?.showToast(
        res.success ? 'Pipeline Executed' : 'Pipeline Completed with Errors',
        `${res.results.length} step(s) on ${selectedTargetId} in ${latency} ms.`,
        res.success ? 'success' : 'warning',
      );
    } catch (err) {
      const latency = Math.round(performance.now() - startedAt);
      appendAuditLogEntry({
        id: `wb-err-${selectedTargetId}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: selectedTargetId,
        target: selectedDevice?.target ?? selectedTargetId,
        protocol,
        summary: steps.map((s) => s.op_type).join(' -> '),
        status:
          err instanceof ApiError && err.category === 'validation'
            ? 'YANG_ERR'
            : 'ERROR',
        latencyMs: latency,
        errorMessage: err instanceof Error ? err.message : String(err),
        steps: structuredClone(steps),
      });
      handleErrorDisplay(err, 'Pipeline Execution Failed');
    }
  };

  const sessionBusy =
    createSessionMutation.isPending ||
    closeSessionMutation.isPending ||
    executeSessionMutation.isPending;
  const runBusy =
    (executeOpMutation.isPending || executeSessionMutation.isPending) &&
    !isValidating;

  return (
    <section aria-label="RPC & Transaction Workbench" className="space-y-4">
      <SessionTransactionBar
        protocol={protocol}
        onChangeProtocol={handleChangeProtocol}
        devices={devices}
        selectedTargetId={selectedTargetId}
        onSelectTarget={onSelectTarget}
        activeSession={activeSession}
        isBusy={sessionBusy || runBusy || isValidating}
        conflictError={conflictError}
        onOpenSession={handleOpenSession}
        onCloseSession={handleCloseSession}
        onSessionAction={handleSessionAction}
        onClearConflict={() => setConflictError(null)}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <SavedPipelinesSidebar
          protocol={protocol}
          onLoadPreset={handleLoadPreset}
          onAddStep={handleAddStep}
        />

        <div className="lg:col-span-9 space-y-4">
          <ManifestInspector
            activeTab={builderTab}
            onSelectTab={setBuilderTab}
            protocol={protocol}
            steps={steps}
            selectedStepIndex={selectedStepIndex}
            onSelectStep={setSelectedStepIndex}
            onMoveStep={handleMoveStep}
            onRemoveStep={handleRemoveStep}
            onClearSteps={handleClearSteps}
            onChangeStep={handleChangeStep}
            yamlText={yamlText}
            dtoJsonText={dtoJsonText}
            dtoEndpointLabel={dtoEndpointLabel}
            isRunning={runBusy}
            isValidating={isValidating}
            onValidate={() => void handleValidateYang()}
            onExecute={() => void handleExecutePipeline()}
          />

          <ResponseInspector
            statusKind={responseStatusKind}
            statusLabel={responseStatusLabel}
            latencyLabel={responseLatencyLabel}
            executionResult={executionResult}
            outputText={responseOutputText}
          />
        </div>
      </div>
    </section>
  );
}
