import yaml from 'js-yaml';
import type {
  ExecutionRequestSchema,
  OperationStepSchema,
  ProtocolLiteral,
  SessionExecutionRequestSchema,
} from '../../api/types';
import {
  groupStepsIntoProtocolBatches,
  normalizeOpType,
  resolveStepProtocol,
  type WorkbenchStep,
} from './presets';

function sanitizeStepForDto(
  step: WorkbenchStep,
  fallbackProtocol: ProtocolLiteral,
): OperationStepSchema {
  const effectiveProtocol = resolveStepProtocol(step, fallbackProtocol);
  const norm = normalizeOpType(step.op_type);
  const out: OperationStepSchema = { op_type: norm };

  if (step.op_id) out.op_id = step.op_id;
  if (step.prefix) out.prefix = step.prefix;

  const cleanPaths = (step.paths ?? []).map((p) => p.trim()).filter(Boolean);
  if (cleanPaths.length > 0) {
    out.paths = cleanPaths;
  }

  if (step.filter_expression && step.filter_expression.trim()) {
    out.filter_expression = step.filter_expression;
    if (step.filter_type) {
      out.filter_type = step.filter_type;
    }
  }

  if (step.datastore && step.datastore !== 'all') {
    out.datastore = step.datastore;
  } else if (norm === 'lock' || norm === 'unlock' || norm === 'validate') {
    out.datastore = step.datastore ?? 'candidate';
  }

  if (step.changes && step.changes.length > 0) {
    out.changes = step.changes.map((ch) => ({
      path: ch.path.trim(),
      operation: ch.operation ?? 'merge',
      ...(ch.operation === 'delete' || ch.operation === 'remove'
        ? {}
        : {
            value: ch.value,
            ...(ch.value_type ? { value_type: ch.value_type } : {}),
          }),
    }));
  }

  if (typeof step.xml_payload === 'string' && step.xml_payload.trim().length > 0) {
    out.xml_payload = step.xml_payload;
  }

  if (step.telemetry) {
    out.telemetry = step.telemetry;
  }

  const rawOpts = step.options ?? {};
  const cleanedOpts: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawOpts)) {
    if (v !== undefined && v !== null && v !== '') {
      cleanedOpts[k] = v;
    }
  }
  if ((norm === 'edit_config' || norm === 'edit') && effectiveProtocol === 'netconf') {
    if (!('commit' in cleanedOpts)) {
      cleanedOpts.commit = false;
    }
  }
  if (Object.keys(cleanedOpts).length > 0) {
    out.options = cleanedOpts;
  }

  return out;
}

export function buildExecutionRequest(params: {
  deviceId: string;
  protocol: ProtocolLiteral;
  steps: WorkbenchStep[];
  schemaProfileId?: string | null;
  validateOnly?: boolean;
  timeoutSeconds?: number;
  continueOnError?: boolean;
}): ExecutionRequestSchema {
  return {
    device_id: params.deviceId,
    protocol: params.protocol,
    operations: params.steps.map((s) => sanitizeStepForDto(s, params.protocol)),
    ...(params.schemaProfileId ? { schema_profile_id: params.schemaProfileId } : {}),
    validate_only: Boolean(params.validateOnly),
    timeout_seconds: params.timeoutSeconds ?? 30,
    continue_on_error: Boolean(params.continueOnError),
  };
}

export function buildSessionExecutionRequest(params: {
  protocol: ProtocolLiteral;
  steps: WorkbenchStep[];
  schemaProfileId?: string | null;
  validateOnly?: boolean;
  timeoutSeconds?: number;
  continueOnError?: boolean;
}): SessionExecutionRequestSchema {
  return {
    protocol: params.protocol,
    operations: params.steps.map((s) => sanitizeStepForDto(s, params.protocol)),
    ...(params.schemaProfileId ? { schema_profile_id: params.schemaProfileId } : {}),
    validate_only: Boolean(params.validateOnly),
    timeout_seconds: params.timeoutSeconds ?? 30,
    continue_on_error: Boolean(params.continueOnError),
  };
}

export interface MixedExecutionBatch {
  batchIndex: number;
  startIndex: number;
  protocol: ProtocolLiteral;
  deviceId: string;
  useSession: boolean;
  sessionId?: string;
  request: ExecutionRequestSchema | SessionExecutionRequestSchema;
}

export function buildMultiProtocolExecutionRequests(params: {
  gnmiDeviceId: string;
  netconfDeviceId: string;
  steps: WorkbenchStep[];
  fallbackProtocol?: ProtocolLiteral;
  netconfSessionId?: string | null;
  schemaProfileId?: string | null;
  validateOnly?: boolean;
  timeoutSeconds?: number;
  continueOnError?: boolean;
}): MixedExecutionBatch[] {
  const batches = groupStepsIntoProtocolBatches(
    params.steps,
    params.fallbackProtocol ?? 'gnmi',
  );
  return batches.map((batch, batchIndex) => {
    const useSession =
      batch.protocol === 'netconf' && Boolean(params.netconfSessionId);
    const deviceId =
      batch.protocol === 'gnmi' ? params.gnmiDeviceId : params.netconfDeviceId;
    const request = useSession
      ? buildSessionExecutionRequest({
          protocol: batch.protocol,
          steps: batch.steps,
          schemaProfileId: params.schemaProfileId,
          validateOnly: params.validateOnly,
          timeoutSeconds: params.timeoutSeconds,
          continueOnError: params.continueOnError,
        })
      : buildExecutionRequest({
          deviceId,
          protocol: batch.protocol,
          steps: batch.steps,
          schemaProfileId: params.schemaProfileId,
          validateOnly: params.validateOnly,
          timeoutSeconds: params.timeoutSeconds,
          continueOnError: params.continueOnError,
        });
    return {
      batchIndex,
      startIndex: batch.startIndex,
      protocol: batch.protocol,
      deviceId,
      useSession,
      ...(useSession && params.netconfSessionId
        ? { sessionId: params.netconfSessionId }
        : {}),
      request,
    };
  });
}

function stepToYamlEntry(
  step: OperationStepSchema,
  protocol: ProtocolLiteral,
): Record<string, unknown> {
  const norm = normalizeOpType(step.op_type);
  const opts = step.options ?? {};
  const paths = (step.paths ?? []).map((p) => p.trim()).filter(Boolean);

  if (norm === 'capability' || norm === 'capabilities') {
    return { capability: {} };
  }

  if (norm === 'get') {
    const params: Record<string, unknown> = {};
    if (paths.length > 0) params.path = paths;
    if (step.prefix) params.prefix = step.prefix;
    if (protocol === 'gnmi') {
      params.type = typeof opts.read_scope === 'string' ? opts.read_scope : 'all';
      params.encoding =
        typeof opts.encoding === 'string' ? opts.encoding : 'json_ietf';
    } else {
      params.source =
        step.datastore && step.datastore !== 'all' ? step.datastore : 'running';
      if (step.filter_expression && step.filter_expression.trim()) {
        params.filter = step.filter_expression;
        if (step.filter_type) params.filter_type = step.filter_type;
      }
    }
    return { get: params };
  }

  if (norm === 'get_config') {
    const params: Record<string, unknown> = {
      source:
        step.datastore && step.datastore !== 'all' ? step.datastore : 'running',
    };
    if (paths.length > 0) params.path = paths;
    if (step.prefix) params.prefix = step.prefix;
    if (step.filter_expression && step.filter_expression.trim()) {
      params.filter = step.filter_expression;
      if (step.filter_type) params.filter_type = step.filter_type;
    }
    return { 'get-config': params };
  }

  if (norm === 'get_schema' || norm === 'schema') {
    const identifier =
      paths[0] || (typeof opts.identifier === 'string' ? opts.identifier : '');
    const params: Record<string, unknown> = {
      identifier,
      format: typeof opts.format === 'string' ? opts.format : 'yang',
    };
    if (typeof opts.version === 'string' && opts.version.trim()) {
      params.version = opts.version.trim();
    }
    return { 'get-schema': params };
  }

  if (norm === 'set') {
    const updateItems: string[] = [];
    const replaceItems: string[] = [];
    const deleteItems: string[] = [];
    const removeItems: string[] = [];
    const createItems: string[] = [];

    for (const ch of step.changes ?? []) {
      const op = ch.operation ?? 'merge';
      const valType = (ch.value_type ?? 'string').trim() || 'string';
      const valStr =
        ch.value === undefined || ch.value === null ? '' : String(ch.value);
      if (op === 'delete') {
        deleteItems.push(ch.path.trim());
      } else if (op === 'remove') {
        removeItems.push(ch.path.trim());
      } else if (op === 'replace') {
        replaceItems.push(`${ch.path.trim()}:::${valType}:::${valStr}`);
      } else if (op === 'create') {
        createItems.push(`${ch.path.trim()}:::${valType}:::${valStr}`);
      } else {
        updateItems.push(`${ch.path.trim()}:::${valType}:::${valStr}`);
      }
    }

    const params: Record<string, unknown> = {};
    if (step.prefix) params.prefix = step.prefix;
    if (updateItems.length > 0) params.update = updateItems;
    if (replaceItems.length > 0) params.replace = replaceItems;
    if (deleteItems.length > 0) params.delete = deleteItems;
    if (removeItems.length > 0 && protocol === 'netconf') {
      params.remove = removeItems;
    }
    if (createItems.length > 0 && protocol === 'netconf') {
      params.create = createItems;
    }
    if (protocol === 'gnmi') {
      params.encoding =
        typeof opts.encoding === 'string' ? opts.encoding : 'json_ietf';
    }
    return { set: params };
  }

  if (norm === 'edit_config' || norm === 'edit') {
    const params: Record<string, unknown> = {
      target:
        step.datastore && step.datastore !== 'all' ? step.datastore : 'candidate',
      default_operation:
        typeof opts.default_operation === 'string'
          ? opts.default_operation
          : 'merge',
      commit: Boolean(opts.commit ?? false),
    };
    if (step.xml_payload && step.xml_payload.trim()) {
      params.config = step.xml_payload;
    }
    return { 'edit-config': params };
  }

  if (norm === 'lock' || norm === 'unlock') {
    return {
      [norm]: {
        target:
          step.datastore && step.datastore !== 'all'
            ? step.datastore
            : 'candidate',
      },
    };
  }

  if (norm === 'validate') {
    const source =
      typeof opts.source_datastore === 'string'
        ? opts.source_datastore
        : step.datastore && step.datastore !== 'all'
          ? step.datastore
          : 'candidate';
    return { validate: { source } };
  }

  if (norm === 'commit') {
    const confirmed = Boolean(opts.confirmed);
    const params: Record<string, unknown> = { confirmed };
    if (confirmed) {
      params.confirm_timeout = Number(opts.confirm_timeout ?? 60);
    }
    if (typeof opts.persist === 'string' && opts.persist.trim()) {
      params.persist = opts.persist.trim();
    }
    if (typeof opts.persist_id === 'string' && opts.persist_id.trim()) {
      params.persist_id = opts.persist_id.trim();
    }
    return { commit: params };
  }

  if (norm === 'cancel_commit') {
    const params: Record<string, unknown> = {};
    if (typeof opts.persist_id === 'string' && opts.persist_id.trim()) {
      params.persist_id = opts.persist_id.trim();
    }
    return { 'cancel-commit': params };
  }

  if (norm === 'discard_changes') {
    return { 'discard-changes': {} };
  }

  return { [norm.replace(/_/g, '-')]: {} };
}

export function exportCliYamlManifest(params: {
  targetAddress: string;
  protocol: ProtocolLiteral;
  steps: WorkbenchStep[];
}): string {
  const targetKey = params.targetAddress.trim() || '127.0.0.1:57400';
  const manifest = {
    protocol: params.protocol,
    targets: {
      [targetKey]: {
        operations: params.steps.map((s) =>
          stepToYamlEntry(s, resolveStepProtocol(s, params.protocol)),
        ),
      },
    },
  };
  return yaml.dump(manifest, {
    lineWidth: 120,
    noRefs: true,
    quotingType: '"',
  });
}

export function exportMultiProtocolYamlManifest(params: {
  gnmiTargetAddress: string;
  netconfTargetAddress: string;
  steps: WorkbenchStep[];
  fallbackProtocol?: ProtocolLiteral;
}): string {
  const batches = groupStepsIntoProtocolBatches(
    params.steps,
    params.fallbackProtocol ?? 'gnmi',
  );
  if (batches.length === 0) {
    return exportCliYamlManifest({
      targetAddress:
        (params.fallbackProtocol ?? 'gnmi') === 'netconf'
          ? params.netconfTargetAddress
          : params.gnmiTargetAddress,
      protocol: params.fallbackProtocol ?? 'gnmi',
      steps: [],
    });
  }
  return batches
    .map((batch) =>
      exportCliYamlManifest({
        targetAddress:
          batch.protocol === 'gnmi'
            ? params.gnmiTargetAddress
            : params.netconfTargetAddress,
        protocol: batch.protocol,
        steps: batch.steps,
      }).trimEnd(),
    )
    .join('\n---\n');
}
