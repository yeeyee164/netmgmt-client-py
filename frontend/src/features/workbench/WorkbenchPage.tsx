import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { useExecuteOperation } from '../../api/operations';
import {
  useDeviceSchemaSummary,
  useSchemaProfiles,
} from '../../api/schemas';
import {
  useCloseSession,
  useCreateSession,
  useExecuteSessionOperations,
  useSessions,
} from '../../api/sessions';
import type {
  DeviceProfileResponseSchema,
  ExecutionRequestSchema,
  ExecutionResultSchema,
  OperationStepSchema,
  ProtocolLiteral,
  SessionExecutionRequestSchema,
  SessionInfoResponseSchema,
  StepResultSchema,
} from '../../api/types';
import { ResizableSplit } from '../../components/ResizableSplit';
import { useOptionalToast } from '../../components/ToastProvider';
import {
  appendAuditLogEntry,
  buildBoundedJsonPreview,
  formatTimeStampNow,
  summarizeStepResults,
} from '../devices/sessionStore';
import { FloatingRpcEditorModal } from './FloatingRpcEditorModal';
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
import { YangProfileInspectorModal } from './YangProfileInspectorModal';
import {
  buildExecutionRequest,
  buildMultiProtocolExecutionRequests,
  buildSessionExecutionRequest,
  exportCliYamlManifest,
  exportMultiProtocolYamlManifest,
} from './manifest';
import {
  PIPELINE_PRESETS,
  createDefaultStep,
  derivePipelineProtocol,
  formatPipelineProtocolLabel,
  resolveStepProtocol,
  tagStepsWithProtocol,
  type PipelinePreset,
  type PipelineProtocolKind,
  type WorkbenchStep,
} from './presets';
import {
  getWorkbenchDraft,
  saveWorkbenchDraft,
  useSavedPipelines,
} from './workbenchStore';

export interface QueuedWorkbenchPayload {
  deviceId: string;
  protocol: PipelineProtocolKind;
  steps: WorkbenchStep[];
  summary: string;
}

export interface WorkbenchPageProps {
  devices: DeviceProfileResponseSchema[];
  selectedTargetId: string;
  onSelectTarget: (deviceId: string) => void;
  queuedWorkbench: QueuedWorkbenchPayload | null;
  onConsumedQueuedWorkbench: () => void;
  onOpenSchemaProfile?: (profileId: string) => void;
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
  onOpenSchemaProfile,
}: WorkbenchPageProps) {
  const toast = useOptionalToast();
  const initialProto: ProtocolLiteral = useMemo(() => {
    const dev = devices.find((d) => d.device_id === selectedTargetId);
    return dev?.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi';
  }, [devices, selectedTargetId]);

  const {
    pipelines: savedPipelines,
    saveNewPipeline,
    updateSavedPipeline,
    duplicateSavedPipeline,
    deleteSavedPipeline,
    resetSavedPipelinesToDefaults,
  } = useSavedPipelines();

  const initialDraft = useMemo(() => getWorkbenchDraft(), []);

  const [protocol, setProtocol] = useState<ProtocolLiteral>(
    () => initialDraft?.protocol ?? initialProto,
  );
  const [steps, setSteps] = useState<WorkbenchStep[]>(() =>
    initialDraft && initialDraft.steps.length > 0
      ? tagStepsWithProtocol(initialDraft.steps, initialDraft.protocol ?? initialProto)
      : tagStepsWithProtocol(
          (
            PIPELINE_PRESETS.find((p) => p.protocol === initialProto) ??
            PIPELINE_PRESETS[0]
          ).steps,
          initialProto,
        ),
  );
  const [selectedStepIndex, setSelectedStepIndex] = useState<number>(
    () => initialDraft?.selectedStepIndex ?? 0,
  );
  const [builderTab, setBuilderTab] = useState<BuilderTabId>(
    () => initialDraft?.builderTab ?? 'visual',
  );
  const [activePipelineId, setActivePipelineId] = useState<string | null>(
    () => initialDraft?.activePipelineId ?? null,
  );
  const [selectedSchemaProfileId, setSelectedSchemaProfileId] = useState<string>(
    () => initialDraft?.selectedSchemaProfileId ?? '',
  );
  const [gnmiTargetId, setGnmiTargetId] = useState<string>(
    () =>
      initialDraft?.gnmiTargetId ??
      devices.find((d) => d.protocol.toLowerCase() === 'gnmi')?.device_id ??
      '',
  );
  const [netconfTargetId, setNetconfTargetId] = useState<string>(
    () =>
      initialDraft?.netconfTargetId ??
      devices.find((d) => d.protocol.toLowerCase() === 'netconf')?.device_id ??
      '',
  );

  const [savedCollapsed, setSavedCollapsed] = useState(false);
  const [pipelineCollapsed, setPipelineCollapsed] = useState(false);
  const [responseCollapsed, setResponseCollapsed] = useState(false);
  const [floatingEditorOpen, setFloatingEditorOpen] = useState(false);
  const [profileInspectorOpen, setProfileInspectorOpen] = useState(false);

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
  const schemaProfilesQuery = useSchemaProfiles();
  const deviceSchemaQuery = useDeviceSchemaSummary(selectedTargetId);
  const createSessionMutation = useCreateSession();
  const closeSessionMutation = useCloseSession();
  const executeSessionMutation = useExecuteSessionOperations();
  const executeOpMutation = useExecuteOperation();

  const schemaProfiles = useMemo(
    () => schemaProfilesQuery.data ?? [],
    [schemaProfilesQuery.data],
  );

  const selectedDevice = useMemo(
    () => devices.find((d) => d.device_id === selectedTargetId) ?? null,
    [devices, selectedTargetId],
  );

  const gnmiDevices = useMemo(
    () => devices.filter((d) => d.protocol.toLowerCase() === 'gnmi'),
    [devices],
  );
  const netconfDevices = useMemo(
    () => devices.filter((d) => d.protocol.toLowerCase() === 'netconf'),
    [devices],
  );

  // Keep per-protocol fallback targets valid as device inventory changes
  useEffect(() => {
    if (
      gnmiDevices.length > 0 &&
      !gnmiDevices.some((d) => d.device_id === gnmiTargetId)
    ) {
      setGnmiTargetId(gnmiDevices[0].device_id);
    }
    if (
      netconfDevices.length > 0 &&
      !netconfDevices.some((d) => d.device_id === netconfTargetId)
    ) {
      setNetconfTargetId(netconfDevices[0].device_id);
    }
  }, [gnmiDevices, netconfDevices, gnmiTargetId, netconfTargetId]);

  const pipelineProtocol: PipelineProtocolKind = useMemo(
    () => derivePipelineProtocol(steps, protocol),
    [steps, protocol],
  );
  const isMixedPipeline = pipelineProtocol === 'gnmi+netconf';

  const activeGnmiTargetId =
    selectedDevice?.protocol.toLowerCase() === 'gnmi' && !isMixedPipeline
      ? selectedDevice.device_id
      : gnmiTargetId;
  const activeNetconfTargetId =
    selectedDevice?.protocol.toLowerCase() === 'netconf' && !isMixedPipeline
      ? selectedDevice.device_id
      : netconfTargetId;

  const activeGnmiDevice = useMemo(
    () => devices.find((d) => d.device_id === activeGnmiTargetId) ?? null,
    [devices, activeGnmiTargetId],
  );
  const activeNetconfDevice = useMemo(
    () => devices.find((d) => d.device_id === activeNetconfTargetId) ?? null,
    [devices, activeNetconfTargetId],
  );

  // Persist active draft whenever Workbench state changes
  useEffect(() => {
    saveWorkbenchDraft({
      protocol,
      steps,
      selectedStepIndex,
      builderTab,
      activePipelineId,
      selectedSchemaProfileId,
      gnmiTargetId,
      netconfTargetId,
    });
  }, [
    protocol,
    steps,
    selectedStepIndex,
    builderTab,
    activePipelineId,
    selectedSchemaProfileId,
    gnmiTargetId,
    netconfTargetId,
  ]);

  // Auto-select YANG profile from device binding / catalog when unset
  useEffect(() => {
    const devActive = deviceSchemaQuery.data?.active_profile_id ?? '';
    if (
      devActive &&
      (!selectedSchemaProfileId ||
        !schemaProfiles.some((p) => p.profile_id === selectedSchemaProfileId))
    ) {
      setSelectedSchemaProfileId(devActive);
      return;
    }
    if (
      !selectedSchemaProfileId &&
      schemaProfiles.length > 0
    ) {
      setSelectedSchemaProfileId(schemaProfiles[0].profile_id);
    }
  }, [deviceSchemaQuery.data, schemaProfiles, selectedSchemaProfileId]);

  // Sync active palette tab & matching protocol target when switching target device (never wipes steps)
  const prevTargetRef = useRef<string>(selectedTargetId);
  useEffect(() => {
    if (prevTargetRef.current === selectedTargetId) return;
    prevTargetRef.current = selectedTargetId;
    if (!selectedDevice || queuedWorkbench) return;
    const devProto: ProtocolLiteral =
      selectedDevice.protocol.toLowerCase() === 'netconf' ? 'netconf' : 'gnmi';
    if (devProto === 'gnmi') {
      setGnmiTargetId(selectedDevice.device_id);
    } else {
      setNetconfTargetId(selectedDevice.device_id);
    }
    if (devProto !== protocol) {
      setProtocol(devProto);
    }
  }, [selectedTargetId, selectedDevice, queuedWorkbench, protocol]);

  // Consume queued handoff from Overview / Replay / YANG Explorer
  useEffect(() => {
    if (!queuedWorkbench) return;
    const fallbackProto: ProtocolLiteral =
      queuedWorkbench.protocol === 'netconf' ? 'netconf' : 'gnmi';
    const tagged = tagStepsWithProtocol(queuedWorkbench.steps, fallbackProto);
    const derived = derivePipelineProtocol(tagged, fallbackProto);
    setProtocol(derived === 'netconf' ? 'netconf' : fallbackProto);
    setSteps(tagged);
    setSelectedStepIndex(0);
    setBuilderTab('visual');
    setActivePipelineId(null);
    setConflictError(null);
    onConsumedQueuedWorkbench();
  }, [queuedWorkbench, onConsumedQueuedWorkbench]);

  const activeSession: SessionInfoResponseSchema | null = useMemo(() => {
    const allSessions = sessionsQuery.data ?? [];
    if (!activeNetconfTargetId || (protocol !== 'netconf' && !isMixedPipeline)) {
      return null;
    }
    return (
      allSessions.find(
        (s) =>
          s.device_id === activeNetconfTargetId &&
          s.protocol.toLowerCase() === 'netconf' &&
          s.state !== 'closed' &&
          s.state !== 'expired',
      ) ?? null
    );
  }, [sessionsQuery.data, activeNetconfTargetId, protocol, isMixedPipeline]);

  const handleChangeProtocol = useCallback(
    (nextProto: ProtocolLiteral) => {
      if (nextProto === protocol) return;
      setProtocol(nextProto);
      setConflictError(null);
      toast?.showToast(
        'Palette Switched',
        `Quick-add palette switched to ${nextProto.toUpperCase()}. Existing steps keep their own protocols.`,
        'info',
      );
    },
    [protocol, toast],
  );

  const handleLoadPreset = (preset: PipelinePreset) => {
    const fallback: ProtocolLiteral =
      preset.protocol === 'netconf' ? 'netconf' : 'gnmi';
    const tagged = tagStepsWithProtocol(preset.steps, fallback);
    const firstProto =
      tagged.length > 0 ? resolveStepProtocol(tagged[0], fallback) : fallback;
    setProtocol(firstProto);
    setSteps(tagged);
    setSelectedStepIndex(0);
    setActivePipelineId(preset.id);
    setConflictError(null);
    toast?.showToast('Pipeline Loaded', `Loaded preset: ${preset.name}`, 'info');
  };

  const handleSaveCurrentPipeline = (name: string, desc: string) => {
    const saved = saveNewPipeline({
      name,
      desc,
      protocol: pipelineProtocol,
      steps,
    });
    setActivePipelineId(saved.id);
    toast?.showToast(
      'Pipeline Saved',
      `Saved "${saved.name}" (${formatPipelineProtocolLabel(saved.protocol)}) persistently.`,
      'success',
    );
  };

  const handleOverwriteActivePipeline = () => {
    if (!activePipelineId) return;
    const updated = updateSavedPipeline(activePipelineId, {
      protocol: pipelineProtocol,
      steps,
    });
    if (updated) {
      toast?.showToast(
        'Pipeline Updated',
        `Updated "${updated.name}" (${formatPipelineProtocolLabel(updated.protocol)}).`,
        'success',
      );
    }
  };

  const handleRenameSavedPipeline = (id: string, name: string, desc: string) => {
    const updated = updateSavedPipeline(id, { name, desc });
    if (updated) {
      toast?.showToast('Pipeline Renamed', `Renamed to "${updated.name}".`, 'info');
    }
  };

  const handleDuplicateSavedPipeline = (id: string) => {
    const copy = duplicateSavedPipeline(id);
    if (copy) {
      toast?.showToast('Pipeline Duplicated', `Created "${copy.name}".`, 'info');
    }
  };

  const handleDeleteSavedPipeline = (id: string) => {
    deleteSavedPipeline(id);
    if (activePipelineId === id) {
      setActivePipelineId(null);
    }
    toast?.showToast('Pipeline Deleted', 'Removed pipeline from Saved Pipelines.', 'warning');
  };

  const handleResetSavedPipelines = () => {
    resetSavedPipelinesToDefaults();
    setActivePipelineId(null);
    toast?.showToast('Presets Restored', 'Restored default built-in pipelines.', 'info');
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

  const handleChangeStep = (updated: WorkbenchStep) => {
    setSteps((prev) =>
      prev.map((s, idx) => (idx === selectedStepIndex ? updated : s)),
    );
  };

  const effectiveProfileArg = selectedSchemaProfileId || undefined;
  const singleProtocol: ProtocolLiteral =
    pipelineProtocol === 'netconf' ? 'netconf' : 'gnmi';
  const singleTargetId =
    pipelineProtocol === 'netconf' ? activeNetconfTargetId : activeGnmiTargetId;
  const singleTargetDevice =
    pipelineProtocol === 'netconf' ? activeNetconfDevice : activeGnmiDevice;

  const yamlText = useMemo(() => {
    if (isMixedPipeline) {
      return exportMultiProtocolYamlManifest({
        gnmiTargetAddress:
          activeGnmiDevice?.target ?? activeGnmiTargetId ?? '127.0.0.1:57400',
        netconfTargetAddress:
          activeNetconfDevice?.target ?? activeNetconfTargetId ?? '127.0.0.1:830',
        steps,
        fallbackProtocol: protocol,
      });
    }
    return exportCliYamlManifest({
      targetAddress:
        singleTargetDevice?.target ?? singleTargetId ?? '127.0.0.1:57400',
      protocol: singleProtocol,
      steps,
    });
  }, [
    isMixedPipeline,
    activeGnmiDevice,
    activeGnmiTargetId,
    activeNetconfDevice,
    activeNetconfTargetId,
    singleTargetDevice,
    singleTargetId,
    singleProtocol,
    protocol,
    steps,
  ]);

  const useSessionEndpoint =
    !isMixedPipeline && singleProtocol === 'netconf' && activeSession !== null;

  const mixedBatchesPreview = useMemo(
    () =>
      isMixedPipeline
        ? buildMultiProtocolExecutionRequests({
            gnmiDeviceId: activeGnmiTargetId || 'unselected-gnmi-device',
            netconfDeviceId: activeNetconfTargetId || 'unselected-netconf-device',
            steps,
            fallbackProtocol: protocol,
            netconfSessionId: activeSession?.session_id ?? null,
            schemaProfileId: effectiveProfileArg,
          })
        : [],
    [
      isMixedPipeline,
      activeGnmiTargetId,
      activeNetconfTargetId,
      steps,
      protocol,
      activeSession,
      effectiveProfileArg,
    ],
  );

  const dtoPayload = useMemo(() => {
    if (isMixedPipeline) {
      return mixedBatchesPreview.map((b) => ({
        batch: b.batchIndex + 1,
        protocol: b.protocol,
        endpoint: b.useSession
          ? `POST /api/v1/sessions/${b.sessionId}/operations`
          : 'POST /api/v1/operations/execute',
        payload: b.request,
      }));
    }
    if (useSessionEndpoint) {
      return buildSessionExecutionRequest({
        protocol: singleProtocol,
        steps,
        schemaProfileId: effectiveProfileArg,
      });
    }
    return buildExecutionRequest({
      deviceId: singleTargetId || 'unselected-device',
      protocol: singleProtocol,
      steps,
      schemaProfileId: effectiveProfileArg,
    });
  }, [
    isMixedPipeline,
    mixedBatchesPreview,
    useSessionEndpoint,
    singleTargetId,
    singleProtocol,
    steps,
    effectiveProfileArg,
  ]);

  const dtoJsonText = useMemo(
    () => JSON.stringify(dtoPayload, null, 2),
    [dtoPayload],
  );

  const dtoEndpointLabel = isMixedPipeline
    ? `Sequential Multi-Protocol Batches (${mixedBatchesPreview.length} batches: GNMI+NETCONF)`
    : useSessionEndpoint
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
    const targetForSession = activeNetconfTargetId || selectedTargetId;
    if (!targetForSession) return;
    setConflictError(null);
    try {
      const session = await createSessionMutation.mutateAsync({
        deviceId: targetForSession,
        payload: { protocol: 'netconf' },
      });
      toast?.showToast(
        'Logical Session Opened',
        `Opened NETCONF session ${session.session_id.slice(0, 8)} on ${targetForSession}.`,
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

    const startedAt = performance.now();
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
      const latency = Math.round(
        res.execution_time_ms > 0
          ? res.execution_time_ms
          : performance.now() - startedAt,
      );
      setExecutionResult(res);
      setResponseOutputText(JSON.stringify(res, null, 2));
      setResponseLatencyLabel(`${latency} ms • 1 step`);
      setResponseStatusKind(res.success ? 'ok' : 'error');
      setResponseStatusLabel(res.success ? '200 OK' : res.error_code ?? 'ERR');

      appendAuditLogEntry({
        id: `sess-${selectedTargetId}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: selectedTargetId,
        target: res.target || selectedDevice?.target || selectedTargetId,
        protocol: 'netconf',
        summary: `session ${action}`,
        status: res.success ? 'OK' : 'ERROR',
        latencyMs: latency,
        errorMessage: res.error_summary,
        errorCode: res.error_code,
        source: 'session_action',
        stepResults: summarizeStepResults(res.results),
        responsePreview: buildBoundedJsonPreview(res, 16384),
        executionStats: res.stats,
        steps: [step],
      });

      toast?.showToast(
        res.success ? `Session ${action} OK` : `Session ${action} Failed`,
        res.success
          ? `Executed <${action}> inside session ${activeSession.session_id.slice(0, 8)}.`
          : res.error_summary ?? 'Session operation failed.',
        res.success ? 'success' : 'error',
      );
    } catch (err) {
      const latency = Math.round(performance.now() - startedAt);
      appendAuditLogEntry({
        id: `sess-err-${selectedTargetId}-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: selectedTargetId,
        target: selectedDevice?.target ?? selectedTargetId,
        protocol: 'netconf',
        summary: `session ${action}`,
        status:
          err instanceof ApiError && err.category === 'validation'
            ? 'YANG_ERR'
            : 'ERROR',
        latencyMs: latency,
        errorMessage: err instanceof Error ? err.message : String(err),
        errorCode: err instanceof ApiError ? err.errorCode : null,
        source: 'session_action',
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
        steps: [step],
      });
      handleErrorDisplay(err, `Session ${action} Failed`);
    }
  };

  const [isValidating, setIsValidating] = useState(false);

  const runBatchesSequentially = async (
    validateOnly: boolean,
  ): Promise<ExecutionResultSchema> => {
    const batches = buildMultiProtocolExecutionRequests({
      gnmiDeviceId: activeGnmiTargetId,
      netconfDeviceId: activeNetconfTargetId,
      steps,
      fallbackProtocol: protocol,
      netconfSessionId: activeSession?.session_id ?? null,
      schemaProfileId: effectiveProfileArg,
      validateOnly,
    });

    const combinedResults: StepResultSchema[] = [];
    let totalMs = 0;
    let overallSuccess = true;
    let firstErrorSummary: string | null = null;
    let firstErrorCode: string | null = null;

    for (const batch of batches) {
      const batchRes =
        batch.useSession && batch.sessionId
          ? await executeSessionMutation.mutateAsync({
              sessionId: batch.sessionId,
              payload: batch.request as SessionExecutionRequestSchema,
            })
          : await executeOpMutation.mutateAsync(
              batch.request as ExecutionRequestSchema,
            );
      totalMs += batchRes.execution_time_ms;
      combinedResults.push(...batchRes.results);
      if (!batchRes.success) {
        overallSuccess = false;
        if (!firstErrorSummary) {
          firstErrorSummary = batchRes.error_summary;
          firstErrorCode = batchRes.error_code;
        }
        break;
      }
    }

    const gnmiLabel = activeGnmiDevice?.target ?? activeGnmiTargetId;
    const ncLabel = activeNetconfDevice?.target ?? activeNetconfTargetId;
    return {
      target: `${gnmiLabel} + ${ncLabel}`,
      protocol: 'gnmi+netconf',
      success: overallSuccess,
      results: combinedResults,
      error_summary: firstErrorSummary,
      error_code: firstErrorCode,
      execution_time_ms: totalMs,
      stats: null,
    };
  };

  const handleValidateYang = async () => {
    if (steps.length === 0) {
      toast?.showToast('No Steps', 'Add at least one step to validate.', 'warning');
      return;
    }
    if (isMixedPipeline && (!activeGnmiTargetId || !activeNetconfTargetId)) {
      toast?.showToast(
        'Missing Protocol Target',
        'Select both a gNMI target and a NETCONF target to validate a mixed pipeline.',
        'warning',
      );
      return;
    }
    if (!isMixedPipeline && !singleTargetId) {
      toast?.showToast(
        'No Target Selected',
        `Register or select a ${singleProtocol.toUpperCase()} target device.`,
        'warning',
      );
      return;
    }

    setConflictError(null);
    setIsValidating(true);
    setResponseStatusKind('running');
    setResponseStatusLabel('VALIDATING...');
    try {
      const res = isMixedPipeline
        ? await runBatchesSequentially(true)
        : useSessionEndpoint && activeSession
          ? await executeSessionMutation.mutateAsync({
              sessionId: activeSession.session_id,
              payload: buildSessionExecutionRequest({
                protocol: singleProtocol,
                steps,
                schemaProfileId: effectiveProfileArg,
                validateOnly: true,
              }),
            })
          : await executeOpMutation.mutateAsync(
              buildExecutionRequest({
                deviceId: singleTargetId,
                protocol: singleProtocol,
                steps,
                schemaProfileId: effectiveProfileArg,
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
    if (steps.length === 0) {
      toast?.showToast('No Steps', 'Add at least one step to execute.', 'warning');
      return;
    }
    if (isMixedPipeline && (!activeGnmiTargetId || !activeNetconfTargetId)) {
      toast?.showToast(
        'Missing Protocol Target',
        'Select both a gNMI target and a NETCONF target to run a mixed pipeline.',
        'warning',
      );
      return;
    }
    if (!isMixedPipeline && !singleTargetId) {
      toast?.showToast(
        'No Target Selected',
        `Register or select a ${singleProtocol.toUpperCase()} target device.`,
        'warning',
      );
      return;
    }

    setConflictError(null);
    setResponseStatusKind('running');
    setResponseStatusLabel('RUNNING...');
    const startedAt = performance.now();
    const auditDeviceId = isMixedPipeline
      ? `${activeGnmiTargetId} + ${activeNetconfTargetId}`
      : singleTargetId;
    const auditTarget = isMixedPipeline
      ? `${activeGnmiDevice?.target ?? activeGnmiTargetId} + ${
          activeNetconfDevice?.target ?? activeNetconfTargetId
        }`
      : singleTargetDevice?.target ?? singleTargetId;

    try {
      const res = isMixedPipeline
        ? await runBatchesSequentially(false)
        : useSessionEndpoint && activeSession
          ? await executeSessionMutation.mutateAsync({
              sessionId: activeSession.session_id,
              payload: buildSessionExecutionRequest({
                protocol: singleProtocol,
                steps,
                schemaProfileId: effectiveProfileArg,
              }),
            })
          : await executeOpMutation.mutateAsync(
              buildExecutionRequest({
                deviceId: singleTargetId,
                protocol: singleProtocol,
                steps,
                schemaProfileId: effectiveProfileArg,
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
        id: `wb-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: auditDeviceId,
        target: res.target || auditTarget,
        protocol: pipelineProtocol,
        summary: steps.map((s) => s.op_type).join(' -> '),
        status: res.success ? 'OK' : 'ERROR',
        latencyMs: latency,
        errorMessage: res.error_summary,
        errorCode: res.error_code,
        source: 'workbench',
        stepResults: summarizeStepResults(res.results),
        responsePreview: buildBoundedJsonPreview(res, 16384),
        executionStats: res.stats,
        steps: tagStepsWithProtocol(steps, protocol),
      });

      toast?.showToast(
        res.success ? 'Pipeline Executed' : 'Pipeline Completed with Errors',
        `${res.results.length} step(s) (${formatPipelineProtocolLabel(
          pipelineProtocol,
        )}) in ${latency} ms.`,
        res.success ? 'success' : 'warning',
      );
    } catch (err) {
      const latency = Math.round(performance.now() - startedAt);
      appendAuditLogEntry({
        id: `wb-err-${Date.now()}`,
        timestamp: formatTimeStampNow(),
        deviceId: auditDeviceId,
        target: auditTarget,
        protocol: pipelineProtocol,
        summary: steps.map((s) => s.op_type).join(' -> '),
        status:
          err instanceof ApiError && err.category === 'validation'
            ? 'YANG_ERR'
            : 'ERROR',
        latencyMs: latency,
        errorMessage: err instanceof Error ? err.message : String(err),
        errorCode: err instanceof ApiError ? err.errorCode : null,
        source: 'workbench',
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
        steps: tagStepsWithProtocol(steps, protocol),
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

  const inspectedProfile = useMemo(
    () =>
      schemaProfiles.find((p) => p.profile_id === selectedSchemaProfileId) ??
      null,
    [schemaProfiles, selectedSchemaProfileId],
  );

  return (
    <section aria-label="RPC & Transaction Workbench" className="space-y-4">
      <SessionTransactionBar
        protocol={protocol}
        onChangeProtocol={handleChangeProtocol}
        pipelineProtocol={pipelineProtocol}
        devices={devices}
        selectedTargetId={selectedTargetId}
        onSelectTarget={onSelectTarget}
        gnmiTargetId={activeGnmiTargetId}
        netconfTargetId={activeNetconfTargetId}
        onSelectGnmiTarget={setGnmiTargetId}
        onSelectNetconfTarget={setNetconfTargetId}
        activeSession={activeSession}
        isBusy={sessionBusy || runBusy || isValidating}
        conflictError={conflictError}
        onOpenSession={handleOpenSession}
        onCloseSession={handleCloseSession}
        onSessionAction={handleSessionAction}
        onClearConflict={() => setConflictError(null)}
        schemaProfiles={schemaProfiles}
        selectedSchemaProfileId={selectedSchemaProfileId}
        onSelectSchemaProfile={setSelectedSchemaProfileId}
        onInspectSchemaProfile={() => setProfileInspectorOpen(true)}
      />

      <ResizableSplit
        direction="horizontal"
        storageKey="netmgmt_wb_main_split"
        defaultRatio={0.26}
        minRatio={0.18}
        maxRatio={0.48}
        firstCollapsed={savedCollapsed}
        separatorLabel="Resize Saved Pipelines and Workbench"
        first={
          <SavedPipelinesSidebar
            protocol={protocol}
            onLoadPreset={handleLoadPreset}
            onAddStep={handleAddStep}
            pipelines={savedPipelines}
            activePipelineId={activePipelineId}
            onSaveCurrent={handleSaveCurrentPipeline}
            onOverwriteActive={handleOverwriteActivePipeline}
            onRenamePipeline={handleRenameSavedPipeline}
            onDuplicatePipeline={handleDuplicateSavedPipeline}
            onDeletePipeline={handleDeleteSavedPipeline}
            onResetDefaults={handleResetSavedPipelines}
            collapsed={savedCollapsed}
            onToggleCollapse={() => setSavedCollapsed((prev) => !prev)}
          />
        }
        second={
          <ResizableSplit
            direction="vertical"
            storageKey="netmgmt_wb_vert_split"
            defaultRatio={0.62}
            minRatio={0.28}
            maxRatio={0.85}
            firstCollapsed={pipelineCollapsed}
            secondCollapsed={responseCollapsed}
            separatorLabel="Resize Pipeline Configure and Response Inspector"
            first={
              <ManifestInspector
                activeTab={builderTab}
                onSelectTab={setBuilderTab}
                protocol={protocol}
                pipelineProtocol={pipelineProtocol}
                steps={steps}
                selectedStepIndex={selectedStepIndex}
                onSelectStep={setSelectedStepIndex}
                onMoveStep={handleMoveStep}
                onRemoveStep={handleRemoveStep}
                onClearSteps={handleClearSteps}
                onChangeStep={handleChangeStep}
                onPopOutStep={(idx) => {
                  setSelectedStepIndex(idx);
                  setFloatingEditorOpen(true);
                }}
                collapsed={pipelineCollapsed}
                onToggleCollapse={() => setPipelineCollapsed((prev) => !prev)}
                yamlText={yamlText}
                dtoJsonText={dtoJsonText}
                dtoEndpointLabel={dtoEndpointLabel}
                isRunning={runBusy}
                isValidating={isValidating}
                onValidate={() => void handleValidateYang()}
                onExecute={() => void handleExecutePipeline()}
              />
            }
            second={
              <ResponseInspector
                statusKind={responseStatusKind}
                statusLabel={responseStatusLabel}
                latencyLabel={responseLatencyLabel}
                executionResult={executionResult}
                outputText={responseOutputText}
                collapsed={responseCollapsed}
                onToggleCollapse={() => setResponseCollapsed((prev) => !prev)}
              />
            }
          />
        }
      />

      <FloatingRpcEditorModal
        open={floatingEditorOpen}
        protocol={protocol}
        steps={steps}
        selectedStepIndex={selectedStepIndex}
        onSelectStep={setSelectedStepIndex}
        onChangeStep={handleChangeStep}
        onClose={() => setFloatingEditorOpen(false)}
      />

      <YangProfileInspectorModal
        open={profileInspectorOpen}
        protocol={protocol}
        profile={inspectedProfile}
        profileId={selectedSchemaProfileId}
        onClose={() => setProfileInspectorOpen(false)}
        onOpenInExplorer={(pid) => {
          onOpenSchemaProfile?.(pid);
        }}
      />
    </section>
  );
}
