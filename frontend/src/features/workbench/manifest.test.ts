import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import {
  buildExecutionRequest,
  buildSessionExecutionRequest,
  exportCliYamlManifest,
} from './manifest';
import { PIPELINE_PRESETS } from './presets';

describe('Workbench manifest & DTO serialization', () => {
  it('builds strict ExecutionRequestSchema and SessionExecutionRequestSchema without extra keys', () => {
    const gnmiSteps = PIPELINE_PRESETS[0].steps;
    const execReq = buildExecutionRequest({
      deviceId: 'srlinux-spine-01',
      protocol: 'gnmi',
      steps: gnmiSteps,
      validateOnly: true,
    });

    expect(execReq).toEqual({
      device_id: 'srlinux-spine-01',
      protocol: 'gnmi',
      operations: [
        { op_type: 'capability' },
        {
          op_type: 'get',
          paths: ['/interfaces/interface[name=ethernet-1/1]/state'],
          options: { encoding: 'json_ietf', read_scope: 'all' },
        },
        {
          op_type: 'set',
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
      validate_only: true,
      timeout_seconds: 30,
      continue_on_error: false,
    });

    const netconfSteps = PIPELINE_PRESETS[2].steps;
    const sessReq = buildSessionExecutionRequest({
      protocol: 'netconf',
      steps: netconfSteps,
    });
    expect('device_id' in sessReq).toBe(false);
    expect(sessReq.operations[1].op_type).toBe('edit_config');
    expect(sessReq.operations[1].options?.commit).toBe(false);
  });

  it('exports CLI-compatible gNMI YAML manifest with strict PATH:::TYPE:::VALUE mutations', () => {
    const yamlStr = exportCliYamlManifest({
      targetAddress: '172.20.20.2:57400',
      protocol: 'gnmi',
      steps: [
        { op_type: 'capability' },
        {
          op_type: 'get',
          paths: ['/interfaces/interface[name=ethernet-1/1]/state'],
          options: { encoding: 'json_ietf', read_scope: 'all' },
        },
        {
          op_type: 'set',
          changes: [
            {
              path: '/interfaces/interface[name=ethernet-1/1]/config/mtu',
              operation: 'replace',
              value: 9000,
              value_type: 'uint16',
            },
            {
              path: '/interfaces/interface[name=ethernet-1/1]/config/description',
              operation: 'delete',
            },
          ],
          options: { encoding: 'json_ietf' },
        },
      ],
    });

    const parsed = yaml.load(yamlStr) as {
      protocol: string;
      targets: Record<string, { operations: Array<Record<string, unknown>> }>;
    };
    expect(parsed.protocol).toBe('gnmi');
    const ops = parsed.targets['172.20.20.2:57400'].operations;
    expect(ops).toEqual([
      { capability: {} },
      {
        get: {
          path: ['/interfaces/interface[name=ethernet-1/1]/state'],
          type: 'all',
          encoding: 'json_ietf',
        },
      },
      {
        set: {
          replace: ['/interfaces/interface[name=ethernet-1/1]/config/mtu:::uint16:::9000'],
          delete: ['/interfaces/interface[name=ethernet-1/1]/config/description'],
          encoding: 'json_ietf',
        },
      },
    ]);
  });

  it('exports CLI-compatible NETCONF staged transaction YAML with commit=false on edit-config', () => {
    const netconfSteps = PIPELINE_PRESETS[2].steps;
    const yamlStr = exportCliYamlManifest({
      targetAddress: '172.20.20.5:830',
      protocol: 'netconf',
      steps: netconfSteps,
    });

    const parsed = yaml.load(yamlStr) as {
      protocol: string;
      targets: Record<string, { operations: Array<Record<string, unknown>> }>;
    };
    expect(parsed.protocol).toBe('netconf');
    const ops = parsed.targets['172.20.20.5:830'].operations;
    expect(ops[0]).toEqual({ lock: { target: 'candidate' } });
    expect(ops[1]).toMatchObject({
      'edit-config': {
        target: 'candidate',
        default_operation: 'merge',
        commit: false,
      },
    });
    expect(ops[2]).toEqual({ validate: { source: 'candidate' } });
    expect(ops[3]).toEqual({ commit: { confirmed: true, confirm_timeout: 60 } });
    expect(ops[4]).toEqual({ unlock: { target: 'candidate' } });
  });
});
