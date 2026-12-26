import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Maximize2, Plus, Trash2 } from 'lucide-react';
import type {
  DatastoreLiteral,
  FilterTypeLiteral,
  MutationChangeSchema,
  MutationOperationLiteral,
  ProtocolLiteral,
} from '../../api/types';
import {
  normalizeOpType,
  resolveStepProtocol,
  type WorkbenchStep,
} from './presets';

export interface StepEditorProps {
  protocol: ProtocolLiteral;
  step: WorkbenchStep | undefined;
  stepIndex: number;
  onChange: (updated: WorkbenchStep) => void;
  onPopOut?: () => void;
  isFloating?: boolean;
}

const GNMI_ENCODINGS = ['json_ietf', 'json', 'proto', 'ascii', 'bytes'] as const;
const GNMI_VALUE_TYPES = [
  'string',
  'uint16',
  'uint32',
  'uint64',
  'int32',
  'int64',
  'bool',
  'float',
  'json',
  'json_ietf',
] as const;

const NETCONF_XML_TEMPLATES = {
  interfaceMtu: `<config>
  <interfaces xmlns="http://openconfig.net/yang/interfaces">
    <interface>
      <name>eth0</name>
      <config>
        <mtu>1500</mtu>
      </config>
    </interface>
  </interfaces>
</config>`,
  hostname: `<config>
  <system xmlns="http://openconfig.net/yang/system">
    <config>
      <hostname>edge-router-01</hostname>
    </config>
  </system>
</config>`,
  subtreeFilter: `<interfaces xmlns="http://openconfig.net/yang/interfaces">
  <interface>
    <name>eth0</name>
  </interface>
</interfaces>`,
} as const;

function coerceMutationValue(raw: string, valueType?: string | null): unknown {
  const t = (valueType ?? 'string').toLowerCase();
  if (
    t === 'int' ||
    t === 'int8' ||
    t === 'int16' ||
    t === 'int32' ||
    t === 'int64' ||
    t === 'uint' ||
    t === 'uint8' ||
    t === 'uint16' ||
    t === 'uint32' ||
    t === 'uint64'
  ) {
    if (raw.trim() !== '' && /^-?\d+$/.test(raw.trim())) {
      return Number(raw.trim());
    }
    return raw;
  }
  if (t === 'float' || t === 'double' || t === 'decimal' || t === 'decimal64') {
    if (raw.trim() !== '' && !Number.isNaN(Number(raw.trim()))) {
      return Number(raw.trim());
    }
    return raw;
  }
  if (t === 'bool' || t === 'boolean') {
    if (raw.trim().toLowerCase() === 'true') return true;
    if (raw.trim().toLowerCase() === 'false') return false;
    return raw;
  }
  return raw;
}

interface MutationChangesEditorProps {
  protocol: ProtocolLiteral;
  changes: MutationChangeSchema[];
  onChangeList: (next: MutationChangeSchema[]) => void;
}

function MutationChangesEditor({
  protocol,
  changes,
  onChangeList,
}: MutationChangesEditorProps) {
  const updateChange = (
    changeIdx: number,
    patch: Partial<MutationChangeSchema>,
  ) => {
    onChangeList(
      changes.map((ch, idx) => (idx === changeIdx ? { ...ch, ...patch } : ch)),
    );
  };

  const addChange = () => {
    onChangeList([
      ...changes,
      {
        path: '/interfaces/interface[name=ethernet-1/1]/config/description',
        operation: 'merge',
        value: '',
        value_type: 'string',
      },
    ]);
  };

  const removeChange = (changeIdx: number) => {
    onChangeList(changes.filter((_, idx) => idx !== changeIdx));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Mutation Changes ({changes.length})
        </span>
        <button
          type="button"
          onClick={addChange}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-[11px] font-semibold"
        >
          <Plus className="w-3 h-3" aria-hidden="true" />
          <span>Add Change</span>
        </button>
      </div>

      {changes.length === 0 ? (
        <div className="p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-400 text-center">
          Add at least one mutation change.
        </div>
      ) : (
        <div className="space-y-2.5">
          {changes.map((ch, idx) => {
            const op = ch.operation ?? 'merge';
            const isDelete = op === 'delete' || op === 'remove';
            return (
              <div
                key={idx}
                className="p-2.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase text-slate-400">
                    Change #{idx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeChange(idx)}
                    aria-label={`Remove change ${idx + 1}`}
                    className="p-1 rounded text-rose-500 hover:bg-rose-500/15"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor={`change-op-${idx}`}
                      className="block text-[11px] text-slate-500 mb-1"
                    >
                      Operation
                    </label>
                    <select
                      id={`change-op-${idx}`}
                      value={op}
                      onChange={(e) =>
                        updateChange(idx, {
                          operation: e.target.value as MutationOperationLiteral,
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    >
                      <option value="merge">merge (gNMI update)</option>
                      <option value="replace">replace</option>
                      <option value="delete">delete</option>
                      {protocol === 'netconf' && (
                        <>
                          <option value="create">create</option>
                          <option value="remove">remove</option>
                        </>
                      )}
                    </select>
                  </div>

                  {!isDelete && (
                    <div>
                      <label
                        htmlFor={`change-type-${idx}`}
                        className="block text-[11px] text-slate-500 mb-1"
                      >
                        Value Type
                      </label>
                      <select
                        id={`change-type-${idx}`}
                        value={ch.value_type ?? 'string'}
                        onChange={(e) =>
                          updateChange(idx, {
                            value_type: e.target.value,
                            value: coerceMutationValue(
                              String(ch.value ?? ''),
                              e.target.value,
                            ),
                          })
                        }
                        className="w-full px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                      >
                        {GNMI_VALUE_TYPES.map((vt) => (
                          <option key={vt} value={vt}>
                            {vt}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`change-path-${idx}`}
                    className="block text-[11px] text-slate-500 mb-1"
                  >
                    Target Path (wildcards disallowed)
                  </label>
                  <input
                    id={`change-path-${idx}`}
                    type="text"
                    value={ch.path}
                    onChange={(e) => updateChange(idx, { path: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>

                {!isDelete && (
                  <div>
                    <label
                      htmlFor={`change-val-${idx}`}
                      className="block text-[11px] text-slate-500 mb-1"
                    >
                      Value
                    </label>
                    <input
                      id={`change-val-${idx}`}
                      type="text"
                      value={
                        ch.value === undefined || ch.value === null
                          ? ''
                          : String(ch.value)
                      }
                      onChange={(e) =>
                        updateChange(idx, {
                          value: coerceMutationValue(e.target.value, ch.value_type),
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function StepEditor({
  protocol: fallbackProtocol,
  step,
  stepIndex,
  onChange: onChangeProp,
  onPopOut,
  isFloating = false,
}: StepEditorProps) {
  const lastXmlDraftRef = useRef<string>(step?.xml_payload ?? '');
  const [showAdvancedOpts, setShowAdvancedOpts] = useState(false);
  const [rawOptsDraft, setRawOptsDraft] = useState('{}');
  const [rawOptsError, setRawOptsError] = useState<string | null>(null);
  const [editPayloadMode, setEditPayloadMode] = useState<'xml' | 'changes'>(() =>
    step?.changes && step.changes.length > 0 && !step.xml_payload ? 'changes' : 'xml',
  );

  useEffect(() => {
    setRawOptsDraft(JSON.stringify(step?.options ?? {}, null, 2));
    setRawOptsError(null);
  }, [stepIndex, step?.op_type, step?.options]);

  useEffect(() => {
    if (step?.changes && step.changes.length > 0 && !step.xml_payload) {
      setEditPayloadMode('changes');
    } else {
      setEditPayloadMode('xml');
    }
    lastXmlDraftRef.current = step?.xml_payload ?? '';
  }, [stepIndex, step?.op_type]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!step) {
    return (
      <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-xs text-slate-400">
        Select a step to configure its parameters.
      </div>
    );
  }

  const protocol = resolveStepProtocol(step, fallbackProtocol);
  const onChange = (updated: WorkbenchStep) =>
    onChangeProp({ ...updated, protocol });

  const norm = normalizeOpType(step.op_type);
  const options = step.options ?? {};

  const updateOptions = (patch: Record<string, unknown>) => {
    const merged: Record<string, unknown> = { ...options, ...patch };
    for (const [k, v] of Object.entries(merged)) {
      if (v === undefined) {
        delete merged[k];
      }
    }
    onChange({
      ...step,
      options: merged,
    });
  };

  const applyRawOptions = () => {
    try {
      const parsed = JSON.parse(rawOptsDraft);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setRawOptsError('Advanced options must be a JSON object.');
        return;
      }
      setRawOptsError(null);
      onChange({
        ...step,
        options: parsed as Record<string, unknown>,
      });
    } catch (err) {
      setRawOptsError(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  };

  const renderFields = () => {
    if (norm === 'get' || norm === 'get_config') {
      const pathsText = (step.paths ?? []).join('\n');
      const encoding =
        typeof options.encoding === 'string' ? options.encoding : 'json_ietf';
      const readScope =
        typeof options.read_scope === 'string'
          ? options.read_scope
          : norm === 'get_config'
            ? 'config'
            : 'all';

      return (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="step-paths-input"
              className="block text-[11px] text-slate-500 mb-1"
            >
              {protocol === 'gnmi'
                ? 'gNMI Paths (one per line)'
                : 'Target XPath / Paths (one per line)'}
            </label>
            <textarea
              id="step-paths-input"
              rows={isFloating ? 3 : 2}
              value={pathsText}
              onChange={(e) =>
                onChange({
                  ...step,
                  paths: e.target.value.split('\n'),
                })
              }
              placeholder="/interfaces/interface[name=ethernet-1/1]/state"
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="step-prefix-input"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Prefix (optional)
              </label>
              <input
                id="step-prefix-input"
                type="text"
                value={step.prefix ?? ''}
                onChange={(e) =>
                  onChange({
                    ...step,
                    prefix: e.target.value || null,
                  })
                }
                placeholder="/interfaces"
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              />
            </div>

            {protocol === 'gnmi' ? (
              <div>
                <label
                  htmlFor="step-read-scope"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Data Scope (<code>read_scope</code>)
                </label>
                <select
                  id="step-read-scope"
                  value={readScope}
                  onChange={(e) => updateOptions({ read_scope: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                >
                  <option value="all">all</option>
                  <option value="config">config</option>
                  <option value="state">state</option>
                  <option value="operational">operational</option>
                </select>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="step-datastore-select"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Source Datastore
                </label>
                <select
                  id="step-datastore-select"
                  value={step.datastore ?? 'running'}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      datastore: e.target.value as DatastoreLiteral,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                >
                  <option value="running">running</option>
                  <option value="candidate">candidate</option>
                  <option value="startup">startup</option>
                  <option value="operational">operational</option>
                  <option value="intended">intended</option>
                  <option value="all">all</option>
                </select>
              </div>
            )}
          </div>

          {protocol === 'gnmi' ? (
            <div>
              <label
                htmlFor="step-gnmi-encoding"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Encoding
              </label>
              <select
                id="step-gnmi-encoding"
                value={encoding}
                onChange={(e) => updateOptions({ encoding: e.target.value })}
                className="w-full sm:w-1/2 px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                {GNMI_ENCODINGS.map((enc) => (
                  <option key={enc} value={enc}>
                    {enc}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label
                    htmlFor="step-filter-type"
                    className="block text-[11px] text-slate-500 mb-1"
                  >
                    Filter Type
                  </label>
                  <select
                    id="step-filter-type"
                    value={step.filter_type ?? ''}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        filter_type: e.target.value
                          ? (e.target.value as FilterTypeLiteral)
                          : null,
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  >
                    <option value="">None (use paths)</option>
                    <option value="xpath">xpath</option>
                    <option value="subtree">subtree</option>
                  </select>
                </div>

                {step.filter_type !== 'subtree' && (
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="step-filter-expr"
                      className="block text-[11px] text-slate-500 mb-1"
                    >
                      Filter Expression (optional)
                    </label>
                    <input
                      id="step-filter-expr"
                      type="text"
                      value={step.filter_expression ?? ''}
                      onChange={(e) =>
                        onChange({
                          ...step,
                          filter_expression: e.target.value || null,
                        })
                      }
                      placeholder="/interfaces/interface[name='eth0']"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                )}
              </div>

              {step.filter_type === 'subtree' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="step-filter-expr"
                      className="block text-[11px] text-slate-500"
                    >
                      XML Subtree Filter
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...step,
                          filter_expression: NETCONF_XML_TEMPLATES.subtreeFilter,
                        })
                      }
                      className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-mono hover:bg-cyan-500/20"
                    >
                      Insert Subtree Template
                    </button>
                  </div>
                  <textarea
                    id="step-filter-expr"
                    rows={isFloating ? 8 : 4}
                    value={step.filter_expression ?? ''}
                    onChange={(e) =>
                      onChange({
                        ...step,
                        filter_expression: e.target.value || null,
                      })
                    }
                    placeholder="<interfaces xmlns='http://openconfig.net/yang/interfaces'/>"
                    className="term-surface w-full p-2.5 rounded-xl bg-term text-cyan-300 border border-slate-800 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      );
    }

    if (norm === 'set') {
      const changes: MutationChangeSchema[] = step.changes ?? [];
      const encoding =
        typeof options.encoding === 'string' ? options.encoding : 'json_ietf';

      return (
        <div className="space-y-3">
          <MutationChangesEditor
            protocol={protocol}
            changes={changes}
            onChangeList={(next) => onChange({ ...step, changes: next })}
          />

          {protocol === 'gnmi' && (
            <div>
              <label
                htmlFor="set-gnmi-encoding"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Encoding
              </label>
              <select
                id="set-gnmi-encoding"
                value={encoding}
                onChange={(e) => updateOptions({ encoding: e.target.value })}
                className="w-full sm:w-1/2 px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                {GNMI_ENCODINGS.map((enc) => (
                  <option key={enc} value={enc}>
                    {enc}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      );
    }

    if (norm === 'edit_config' || norm === 'edit') {
      const defOp =
        typeof options.default_operation === 'string'
          ? options.default_operation
          : 'merge';
      const testOp =
        typeof options.test_option === 'string' ? options.test_option : '';
      const errOp =
        typeof options.error_option === 'string'
          ? options.error_option
          : 'stop-on-error';
      const commitOnEdit = Boolean(options.commit ?? false);
      const lockTarget = Boolean(options.lock_target ?? false);
      const validateCand = Boolean(options.validate_candidate ?? false);
      const confirmed = Boolean(options.confirmed ?? false);
      const confirmTimeout = Number(options.confirm_timeout ?? 60);

      const handleSwitchToXml = () => {
        if (editPayloadMode === 'xml') return;
        const { changes: _removed, ...rest } = step;
        onChange({
          ...rest,
          xml_payload: step.xml_payload ?? lastXmlDraftRef.current,
        });
        setEditPayloadMode('xml');
      };

      const handleSwitchToChanges = () => {
        if (editPayloadMode === 'changes') return;
        if (typeof step.xml_payload === 'string' && step.xml_payload.length > 0) {
          lastXmlDraftRef.current = step.xml_payload;
        }
        const { xml_payload: _removed, ...rest } = step;
        onChange({
          ...rest,
          changes: step.changes ?? [],
        });
        setEditPayloadMode('changes');
      };

      return (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="edit-target-ds"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Target Datastore
              </label>
              <select
                id="edit-target-ds"
                value={step.datastore ?? 'candidate'}
                onChange={(e) =>
                  onChange({
                    ...step,
                    datastore: e.target.value as DatastoreLiteral,
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                <option value="candidate">candidate</option>
                <option value="running">running</option>
                <option value="startup">startup</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="edit-default-op"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Default Operation
              </label>
              <select
                id="edit-default-op"
                value={defOp}
                onChange={(e) =>
                  updateOptions({ default_operation: e.target.value })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                <option value="merge">merge</option>
                <option value="replace">replace</option>
                <option value="none">none</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="edit-test-option"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Test Option (<code>test_option</code>)
              </label>
              <select
                id="edit-test-option"
                value={testOp}
                onChange={(e) =>
                  updateOptions({ test_option: e.target.value || undefined })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                <option value="">Server default</option>
                <option value="test-then-set">test-then-set</option>
                <option value="set">set</option>
                <option value="test-only">test-only</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="edit-error-option"
                className="block text-[11px] text-slate-500 mb-1"
              >
                Error Option (<code>error_option</code>)
              </label>
              <select
                id="edit-error-option"
                value={errOp}
                onChange={(e) => updateOptions({ error_option: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
              >
                <option value="stop-on-error">stop-on-error</option>
                <option value="continue-on-error">continue-on-error</option>
                <option value="rollback-on-error">rollback-on-error</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="flex items-center gap-2 p-2 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={commitOnEdit}
                onChange={(e) => updateOptions({ commit: e.target.checked })}
                className="rounded accent-cyan-600"
              />
              <span>Auto-commit</span>
            </label>
            <label className="flex items-center gap-2 p-2 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={lockTarget}
                onChange={(e) => updateOptions({ lock_target: e.target.checked })}
                className="rounded accent-cyan-600"
              />
              <span>Lock target</span>
            </label>
            <label className="flex items-center gap-2 p-2 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={validateCand}
                onChange={(e) =>
                  updateOptions({ validate_candidate: e.target.checked })
                }
                className="rounded accent-cyan-600"
              />
              <span>Validate candidate</span>
            </label>
          </div>

          {commitOnEdit && (
            <div className="p-2.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) =>
                    updateOptions({
                      confirmed: e.target.checked,
                      confirm_timeout: e.target.checked
                        ? confirmTimeout || 60
                        : undefined,
                    })
                  }
                  className="rounded accent-cyan-600"
                />
                <span>Confirmed commit</span>
              </label>
              {confirmed && (
                <div>
                  <label
                    htmlFor="edit-confirm-timeout"
                    className="block text-[10px] text-slate-500 mb-0.5"
                  >
                    Confirm Timeout (sec)
                  </label>
                  <input
                    id="edit-confirm-timeout"
                    type="number"
                    min={1}
                    value={confirmTimeout}
                    onChange={(e) =>
                      updateOptions({
                        confirm_timeout: Math.max(1, Number(e.target.value) || 60),
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] font-medium text-slate-500">
              Payload Mode
            </span>
            <div
              role="group"
              aria-label="Edit Config Payload Mode"
              className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={handleSwitchToXml}
                aria-pressed={editPayloadMode === 'xml'}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  editPayloadMode === 'xml'
                    ? 'bg-surface dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                XML &lt;config&gt;
              </button>
              <button
                type="button"
                onClick={handleSwitchToChanges}
                aria-pressed={editPayloadMode === 'changes'}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  editPayloadMode === 'changes'
                    ? 'bg-surface dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                Structured Changes
              </button>
            </div>
          </div>

          {editPayloadMode === 'xml' ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="edit-xml-payload"
                  className="block text-[11px] text-slate-500"
                >
                  XML Config Payload (<code>&lt;config&gt;</code>)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      lastXmlDraftRef.current = NETCONF_XML_TEMPLATES.interfaceMtu;
                      onChange({
                        ...step,
                        xml_payload: NETCONF_XML_TEMPLATES.interfaceMtu,
                      });
                    }}
                    className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-mono hover:bg-cyan-500/20"
                  >
                    + Interface MTU XML
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      lastXmlDraftRef.current = NETCONF_XML_TEMPLATES.hostname;
                      onChange({
                        ...step,
                        xml_payload: NETCONF_XML_TEMPLATES.hostname,
                      });
                    }}
                    className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-mono hover:bg-cyan-500/20"
                  >
                    + Hostname XML
                  </button>
                </div>
              </div>
              <textarea
                id="edit-xml-payload"
                rows={isFloating ? 11 : 5}
                value={step.xml_payload ?? ''}
                onChange={(e) => {
                  lastXmlDraftRef.current = e.target.value;
                  onChange({
                    ...step,
                    xml_payload: e.target.value,
                  });
                }}
                className="term-surface w-full p-2.5 rounded-xl bg-term text-cyan-300 border border-slate-800 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
          ) : (
            <MutationChangesEditor
              protocol="netconf"
              changes={step.changes ?? []}
              onChangeList={(next) => onChange({ ...step, changes: next })}
            />
          )}
        </div>
      );
    }

    if (norm === 'get_schema' || norm === 'schema') {
      const identifier =
        (step.paths && step.paths[0]) ||
        (typeof options.identifier === 'string' ? options.identifier : '');
      const version =
        typeof options.version === 'string' ? options.version : '';
      const format =
        typeof options.format === 'string' ? options.format : 'yang';

      return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="schema-identifier-input"
              className="block text-[11px] text-slate-500 mb-1"
            >
              YANG Identifier
            </label>
            <input
              id="schema-identifier-input"
              type="text"
              value={identifier}
              onChange={(e) => {
                const nextId = e.target.value;
                onChange({
                  ...step,
                  paths: nextId ? [nextId] : [],
                  options: { ...options, identifier: nextId },
                });
              }}
              placeholder="openconfig-interfaces"
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            />
          </div>
          <div>
            <label
              htmlFor="schema-version-input"
              className="block text-[11px] text-slate-500 mb-1"
            >
              Revision / Version
            </label>
            <input
              id="schema-version-input"
              type="text"
              value={version}
              onChange={(e) => updateOptions({ version: e.target.value })}
              placeholder="2024-04-04"
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            />
          </div>
          <div>
            <label
              htmlFor="schema-format-select"
              className="block text-[11px] text-slate-500 mb-1"
            >
              Format
            </label>
            <select
              id="schema-format-select"
              value={format}
              onChange={(e) => updateOptions({ format: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            >
              <option value="yang">yang</option>
              <option value="yin">yin</option>
            </select>
          </div>
        </div>
      );
    }

    if (norm === 'lock' || norm === 'unlock' || norm === 'validate') {
      const ds =
        norm === 'validate'
          ? (typeof options.source_datastore === 'string'
              ? options.source_datastore
              : step.datastore ?? 'candidate')
          : (step.datastore ?? 'candidate');

      return (
        <div>
          <label
            htmlFor="tx-datastore-select"
            className="block text-[11px] text-slate-500 mb-1"
          >
            {norm === 'validate' ? 'Source Datastore' : 'Target Datastore'}
          </label>
          <select
            id="tx-datastore-select"
            value={ds}
            onChange={(e) => {
              const val = e.target.value as DatastoreLiteral;
              onChange({
                ...step,
                datastore: val,
                options:
                  norm === 'validate'
                    ? { ...options, source_datastore: val }
                    : options,
              });
            }}
            className="w-full sm:w-1/2 px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
          >
            <option value="candidate">candidate</option>
            <option value="running">running</option>
            <option value="startup">startup</option>
          </select>
        </div>
      );
    }

    if (norm === 'commit') {
      const confirmed = Boolean(options.confirmed);
      const confirmTimeout = Number(options.confirm_timeout ?? 60);
      const persist = typeof options.persist === 'string' ? options.persist : '';
      const persistId =
        typeof options.persist_id === 'string' ? options.persist_id : '';

      return (
        <div className="space-y-3">
          <label className="flex items-center justify-between p-2.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <div>
              <div className="text-xs font-medium">
                Confirmed Commit (RFC 6241 §8.4)
              </div>
              <div className="text-[11px] text-slate-500">
                Auto-rollbacks running datastore unless confirmed before timeout
              </div>
            </div>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) =>
                updateOptions({
                  confirmed: e.target.checked,
                  confirm_timeout: e.target.checked ? confirmTimeout || 60 : undefined,
                })
              }
              className="w-4 h-4 accent-cyan-600 rounded"
            />
          </label>

          {confirmed && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="commit-confirm-timeout"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Confirm Timeout (sec)
                </label>
                <input
                  id="commit-confirm-timeout"
                  type="number"
                  min={1}
                  value={confirmTimeout}
                  onChange={(e) =>
                    updateOptions({
                      confirm_timeout: Math.max(1, Number(e.target.value) || 60),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
              </div>
              <div>
                <label
                  htmlFor="commit-persist"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Persist Token (optional)
                </label>
                <input
                  id="commit-persist"
                  type="text"
                  value={persist}
                  onChange={(e) => updateOptions({ persist: e.target.value })}
                  placeholder="persist-id"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
              </div>
              <div>
                <label
                  htmlFor="commit-persist-id"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Confirm Persist ID
                </label>
                <input
                  id="commit-persist-id"
                  type="text"
                  value={persistId}
                  onChange={(e) => updateOptions({ persist_id: e.target.value })}
                  placeholder="existing persist-id"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                />
              </div>
            </div>
          )}
        </div>
      );
    }

    if (norm === 'cancel_commit') {
      const persistId =
        typeof options.persist_id === 'string' ? options.persist_id : '';
      return (
        <div>
          <label
            htmlFor="cancel-persist-id"
            className="block text-[11px] text-slate-500 mb-1"
          >
            Persist ID (optional)
          </label>
          <input
            id="cancel-persist-id"
            type="text"
            value={persistId}
            onChange={(e) => updateOptions({ persist_id: e.target.value })}
            placeholder="optional persist-id"
            className="w-full sm:w-1/2 px-2.5 py-1.5 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
          />
        </div>
      );
    }

    if (norm === 'discard_changes') {
      return (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Reverts uncommitted changes in the candidate datastore (
          <code>&lt;discard-changes/&gt;</code>).
        </div>
      );
    }

    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        Queries target capabilities and supported YANG models. No additional
        parameters required.
      </div>
    );
  };

  return (
    <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
        <div className="text-xs font-bold font-mono">
          Step #{stepIndex + 1}:{' '}
          <span className="text-cyan-600 dark:text-cyan-400">{step.op_type}</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border ${
              protocol === 'netconf'
                ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                : 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30'
            }`}
          >
            {protocol}
          </span>
          {onPopOut && !isFloating && (
            <button
              type="button"
              onClick={onPopOut}
              aria-label="Pop Out Editor"
              title="Open floating RPC editor window"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-cyan-500/40 text-[10px] font-semibold text-cyan-700 dark:text-cyan-300 transition-colors"
            >
              <Maximize2 className="w-3 h-3" aria-hidden="true" />
              <span>Pop Out Editor</span>
            </button>
          )}
        </div>
      </div>

      {renderFields()}

      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="step-op-id-input"
              className="text-[11px] text-slate-500"
            >
              Step ID (<code>op_id</code>):
            </label>
            <input
              id="step-op-id-input"
              type="text"
              value={step.op_id ?? ''}
              onChange={(e) =>
                onChange({ ...step, op_id: e.target.value || null })
              }
              placeholder="optional-id"
              className="px-2 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono w-36"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedOpts((prev) => !prev)}
            aria-expanded={showAdvancedOpts}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-cyan-600 dark:hover:text-cyan-400"
          >
            {showAdvancedOpts ? (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Advanced Options (JSON)</span>
          </button>
        </div>

        {showAdvancedOpts && (
          <div className="space-y-1.5">
            <textarea
              aria-label="Advanced step options JSON"
              rows={4}
              value={rawOptsDraft}
              onChange={(e) => setRawOptsDraft(e.target.value)}
              className="term-surface w-full p-2 rounded-lg bg-term text-emerald-300 border border-slate-800 font-mono text-[11px]"
            />
            {rawOptsError && (
              <div role="alert" className="text-[11px] text-rose-500">
                {rawOptsError}
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={applyRawOptions}
                className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
              >
                Apply JSON Options
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
