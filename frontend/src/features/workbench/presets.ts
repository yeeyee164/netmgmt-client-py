import {
  PROTOCOL_OPERATION_MATRIX,
  type OperationStepSchema,
  type ProtocolLiteral,
} from '../../api/types';

export type PipelineProtocolKind = 'gnmi' | 'netconf' | 'gnmi+netconf';

export interface WorkbenchStep extends OperationStepSchema {
  protocol?: ProtocolLiteral;
}

export interface PipelinePreset {
  id: string;
  name: string;
  protocol: PipelineProtocolKind;
  desc: string;
  steps: WorkbenchStep[];
}

export const PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: 'gnmi-inspect-set',
    name: 'gNMI Capability + Get + Set',
    protocol: 'gnmi',
    desc: 'Chained unary ops over one gRPC channel',
    steps: [
      { op_type: 'capability', protocol: 'gnmi' },
      {
        op_type: 'get',
        protocol: 'gnmi',
        paths: ['/interfaces/interface[name=ethernet-1/1]/state'],
        datastore: 'all',
        options: { encoding: 'json_ietf', read_scope: 'all' },
      },
      {
        op_type: 'set',
        protocol: 'gnmi',
        changes: [
          {
            path: '/interfaces/interface[name=ethernet-1/1]/config/description',
            operation: 'merge',
            value: 'Uplink-to-Core-01',
            value_type: 'string',
          },
        ],
        options: { encoding: 'json_ietf' },
      },
    ],
  },
  {
    id: 'gnmi-mtu-replace',
    name: 'gNMI MTU Replace Check',
    protocol: 'gnmi',
    desc: 'Replace interface MTU with typed uint16 value',
    steps: [
      {
        op_type: 'set',
        protocol: 'gnmi',
        changes: [
          {
            path: '/interfaces/interface[name=ethernet-1/1]/config/mtu',
            operation: 'replace',
            value: 9000,
            value_type: 'uint16',
          },
        ],
        options: { encoding: 'json_ietf' },
      },
      {
        op_type: 'get',
        protocol: 'gnmi',
        paths: ['/interfaces/interface[name=ethernet-1/1]/config/mtu'],
        datastore: 'all',
        options: { encoding: 'json_ietf', read_scope: 'config' },
      },
    ],
  },
  {
    id: 'netconf-tx-pipeline',
    name: 'NETCONF Candidate Transaction',
    protocol: 'netconf',
    desc: 'Lock -> Edit (commit=false) -> Validate -> Commit -> Unlock',
    steps: [
      { op_type: 'lock', protocol: 'netconf', datastore: 'candidate' },
      {
        op_type: 'edit_config',
        protocol: 'netconf',
        datastore: 'candidate',
        xml_payload: `<config>\n  <interfaces xmlns="http://openconfig.net/yang/interfaces">\n    <interface>\n      <name>eth0</name>\n      <config>\n        <description>Managed via NetMgmt Workbench</description>\n        <mtu>9000</mtu>\n      </config>\n    </interface>\n  </interfaces>\n</config>`,
        options: { default_operation: 'merge', commit: false },
      },
      {
        op_type: 'validate',
        protocol: 'netconf',
        datastore: 'candidate',
        options: { source_datastore: 'candidate' },
      },
      {
        op_type: 'commit',
        protocol: 'netconf',
        datastore: 'candidate',
        options: { confirmed: true, confirm_timeout: 60 },
      },
      { op_type: 'unlock', protocol: 'netconf', datastore: 'candidate' },
    ],
  },
  {
    id: 'netconf-schema-get',
    name: 'NETCONF Get Schema & Config',
    protocol: 'netconf',
    desc: 'Fetch YANG model & running datastore filter',
    steps: [
      {
        op_type: 'get_schema',
        protocol: 'netconf',
        paths: ['openconfig-interfaces'],
        options: {
          identifier: 'openconfig-interfaces',
          version: '2024-04-04',
          format: 'yang',
        },
      },
      {
        op_type: 'get_config',
        protocol: 'netconf',
        datastore: 'running',
        paths: ['/interfaces/interface[name=eth0]'],
      },
    ],
  },
];

export const WORKBENCH_QUICK_ADD_OPS: Record<ProtocolLiteral, readonly string[]> = {
  gnmi: ['capability', 'get', 'set'],
  netconf: [
    'capability',
    'lock',
    'get',
    'get_config',
    'get_schema',
    'edit_config',
    'validate',
    'commit',
    'cancel_commit',
    'discard_changes',
    'unlock',
  ],
};

export function normalizeOpType(opType: string): string {
  return opType.trim().toLowerCase().replace(/-/g, '_');
}

export function isStepAllowedForProtocol(
  opType: string,
  protocol: ProtocolLiteral,
): boolean {
  const norm = normalizeOpType(opType);
  return PROTOCOL_OPERATION_MATRIX[protocol].includes(norm);
}

export function resolveStepProtocol(
  step: WorkbenchStep,
  fallback: ProtocolLiteral = 'gnmi',
): ProtocolLiteral {
  if (step.protocol === 'gnmi' || step.protocol === 'netconf') {
    return step.protocol;
  }
  if (!isStepAllowedForProtocol(step.op_type, 'gnmi')) {
    return 'netconf';
  }
  if (
    (typeof step.xml_payload === 'string' && step.xml_payload.trim().length > 0) ||
    step.filter_type === 'subtree' ||
    (typeof step.filter_expression === 'string' &&
      step.filter_expression.trim().length > 0) ||
    step.datastore === 'candidate' ||
    step.datastore === 'running' ||
    step.datastore === 'startup'
  ) {
    return 'netconf';
  }
  if (typeof step.options?.encoding === 'string') {
    return 'gnmi';
  }
  return fallback;
}

export function tagStepsWithProtocol(
  steps: WorkbenchStep[],
  fallback: ProtocolLiteral = 'gnmi',
): WorkbenchStep[] {
  return steps.map((step) => ({
    ...structuredClone(step),
    protocol: resolveStepProtocol(step, fallback),
  }));
}

export function derivePipelineProtocol(
  steps: WorkbenchStep[],
  fallback: ProtocolLiteral = 'gnmi',
): PipelineProtocolKind {
  if (steps.length === 0) return fallback;
  let hasGnmi = false;
  let hasNetconf = false;
  for (const step of steps) {
    const p = resolveStepProtocol(step, fallback);
    if (p === 'gnmi') hasGnmi = true;
    else hasNetconf = true;
    if (hasGnmi && hasNetconf) return 'gnmi+netconf';
  }
  return hasNetconf ? 'netconf' : 'gnmi';
}

export function formatPipelineProtocolLabel(kind: PipelineProtocolKind): string {
  if (kind === 'gnmi+netconf') return 'GNMI+NETCONF';
  return kind.toUpperCase();
}

export function groupStepsIntoProtocolBatches(
  steps: WorkbenchStep[],
  fallback: ProtocolLiteral = 'gnmi',
): Array<{
  protocol: ProtocolLiteral;
  startIndex: number;
  steps: WorkbenchStep[];
}> {
  const batches: Array<{
    protocol: ProtocolLiteral;
    startIndex: number;
    steps: WorkbenchStep[];
  }> = [];

  steps.forEach((step, idx) => {
    const stepProto = resolveStepProtocol(step, fallback);
    const prev = batches[batches.length - 1];
    if (prev && prev.protocol === stepProto) {
      prev.steps.push(step);
    } else {
      batches.push({
        protocol: stepProto,
        startIndex: idx,
        steps: [step],
      });
    }
  });

  return batches;
}

export function createDefaultStep(
  opType: string,
  protocol: ProtocolLiteral,
): WorkbenchStep {
  const norm = normalizeOpType(opType);
  switch (norm) {
    case 'capability':
    case 'capabilities':
      return { op_type: 'capability', protocol };
    case 'get':
      return {
        op_type: 'get',
        protocol,
        paths: ['/system/state/hostname'],
        datastore: protocol === 'gnmi' ? 'all' : 'running',
        options:
          protocol === 'gnmi'
            ? { encoding: 'json_ietf', read_scope: 'all' }
            : {},
      };
    case 'get_config':
      return {
        op_type: 'get_config',
        protocol: 'netconf',
        datastore: 'running',
        paths: ['/interfaces/interface[name=eth0]'],
      };
    case 'get_schema':
    case 'schema':
      return {
        op_type: 'get_schema',
        protocol: 'netconf',
        paths: ['openconfig-interfaces'],
        options: {
          identifier: 'openconfig-interfaces',
          version: '2024-04-04',
          format: 'yang',
        },
      };
    case 'set':
      return {
        op_type: 'set',
        protocol,
        changes: [
          {
            path: '/interfaces/interface[name=ethernet-1/1]/config/mtu',
            operation: 'merge',
            value: 9000,
            value_type: 'uint16',
          },
        ],
        options: protocol === 'gnmi' ? { encoding: 'json_ietf' } : {},
      };
    case 'edit_config':
    case 'edit':
      return {
        op_type: 'edit_config',
        protocol: 'netconf',
        datastore: 'candidate',
        xml_payload:
          '<config>\n  <system xmlns="http://openconfig.net/yang/system">\n    <config><hostname>ocnos-pe-01</hostname></config>\n  </system>\n</config>',
        options: {
          default_operation: 'merge',
          commit: false,
        },
      };
    case 'lock':
    case 'unlock':
      return { op_type: norm, protocol: 'netconf', datastore: 'candidate' };
    case 'validate':
      return {
        op_type: 'validate',
        protocol: 'netconf',
        datastore: 'candidate',
        options: { source_datastore: 'candidate' },
      };
    case 'commit':
      return {
        op_type: 'commit',
        protocol: 'netconf',
        datastore: 'candidate',
        options: { confirmed: false, confirm_timeout: 60 },
      };
    case 'cancel_commit':
      return { op_type: 'cancel_commit', protocol: 'netconf', options: {} };
    case 'discard_changes':
      return { op_type: 'discard_changes', protocol: 'netconf' };
    default:
      return { op_type: norm, protocol };
  }
}

export function summarizeStep(step: OperationStepSchema): string {
  const norm = normalizeOpType(step.op_type);
  if (step.paths && step.paths.length > 0) {
    return step.paths[0];
  }
  if (step.changes && step.changes.length > 0) {
    const first = step.changes[0];
    return `${first.operation ?? 'merge'}: ${first.path}`;
  }
  if (step.filter_expression) {
    return `${step.filter_type ?? 'filter'}: ${step.filter_expression.slice(0, 48)}`;
  }
  if (norm === 'get_schema') {
    const ident = step.options?.identifier;
    return typeof ident === 'string' && ident ? ident : 'schema';
  }
  if (norm === 'commit') {
    if (step.options?.confirmed) {
      const timeout = Number(step.options.confirm_timeout ?? 60);
      return `confirmed (${timeout}s)`;
    }
    return 'commit';
  }
  if (norm === 'edit_config' || norm === 'edit') {
    return `target: ${step.datastore ?? 'candidate'} (commit=${Boolean(step.options?.commit)})`;
  }
  if (norm === 'lock' || norm === 'unlock' || norm === 'validate') {
    return `datastore: ${step.datastore ?? 'candidate'}`;
  }
  return 'default';
}
