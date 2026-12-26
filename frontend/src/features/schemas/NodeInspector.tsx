import { useEffect, useMemo, useState } from 'react';
import type { SchemaTreeNodeSchema } from '../../api/types';
import { CodeViewer } from '../../components/CodeViewer';
import { LeafValidatorSandbox } from './LeafValidatorSandbox';

export interface NodeInspectorProps {
  profileId: string;
  selectedTargetId: string;
  node: SchemaTreeNodeSchema | null;
  onSendGet: (path: string) => void;
  onSendSet: (path: string, value: string, valueType: string | null) => void;
  onSubscribe: (path: string) => void;
}

function buildWirePreview(node: SchemaTreeNodeSchema, candidateValue: string): string {
  const sample = candidateValue || (node.type?.includes('int') ? '9000' : 'sample');
  if (node.kind === 'leaf' || node.kind === 'leaf-list') {
    return JSON.stringify(
      {
        gnmi_update: {
          path: node.path,
          value: sample,
          value_type: node.type ?? 'string',
        },
        netconf_xpath: node.path,
      },
      null,
      2,
    );
  }
  return `<filter type="xpath" select="${node.path}" />`;
}

export function NodeInspector({
  profileId,
  selectedTargetId,
  node,
  onSendGet,
  onSendSet,
  onSubscribe,
}: NodeInspectorProps) {
  const [candidateValue, setCandidateValue] = useState('');

  useEffect(() => {
    setCandidateValue('');
  }, [node?.id]);

  const previewText = useMemo(
    () => (node ? buildWirePreview(node, candidateValue) : ''),
    [node, candidateValue],
  );

  if (!node) {
    return (
      <div className="p-8 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm text-center text-xs text-slate-400">
        Select a YANG node from the tree to inspect its metadata, constraints,
        and validation sandbox.
      </div>
    );
  }

  const isLeaf = node.kind === 'leaf' || node.kind === 'leaf-list';
  const isWritable = node.config;

  return (
    <div className="p-5 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold font-mono">{node.name}</h3>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono uppercase bg-slate-100 dark:bg-slate-800">
              {node.kind}
            </span>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono ${
                isWritable
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {isWritable ? 'config (rw)' : 'state (ro)'}
            </span>
          </div>
          <div className="mt-1.5 text-xs font-mono text-cyan-600 dark:text-cyan-400 break-all">
            {node.path}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onSendGet(node.path)}
            className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors"
          >
            Send GET to Workbench
          </button>
          <button
            type="button"
            disabled={!isWritable}
            onClick={() => onSendSet(node.path, candidateValue, node.type)}
            title={
              isWritable
                ? 'Append a SET step for this node in Workbench'
                : 'Read-only state node cannot be mutated'
            }
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors"
          >
            Send SET
          </button>
          <button
            type="button"
            onClick={() => onSubscribe(node.path)}
            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-semibold transition-colors"
          >
            Subscribe
          </button>
        </div>
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        {node.description ?? 'No YANG description provided for this schema node.'}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            YANG Data Type
          </div>
          <div className="mt-1 font-mono font-semibold">
            {node.type ?? node.kind}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">
            Schema Constraint
          </div>
          <div className="mt-1 font-mono font-semibold">
            {node.constraint ??
              (node.keys.length > 0
                ? `list keys: ${node.keys.join(', ')}`
                : 'Structural / unconstrained')}
          </div>
        </div>
      </div>

      {isLeaf && (
        <LeafValidatorSandbox
          profileId={profileId}
          selectedTargetId={selectedTargetId}
          node={node}
          value={candidateValue}
          onChangeValue={setCandidateValue}
        />
      )}

      <CodeViewer
        title="Wire Selector / Payload Preview"
        code={previewText}
        copyLabel="Copy Preview"
        textClassName="text-cyan-300"
      />
    </div>
  );
}
