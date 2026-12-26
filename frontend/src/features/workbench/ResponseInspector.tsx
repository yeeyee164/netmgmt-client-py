import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ExecutionResultSchema } from '../../api/types';
import { CodeViewer } from '../../components/CodeViewer';

export type ResponseStatusKind =
  | 'idle'
  | 'running'
  | 'ok'
  | 'validated'
  | 'validation_error'
  | 'conflict'
  | 'error';

export interface ResponseInspectorProps {
  statusKind: ResponseStatusKind;
  statusLabel: string;
  latencyLabel: string | null;
  executionResult: ExecutionResultSchema | null;
  outputText: string;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

const PILL_CLASS: Record<ResponseStatusKind, string> = {
  idle: 'bg-slate-100 dark:bg-slate-800 text-slate-500',
  running: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 animate-pulse',
  ok: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  validated: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  validation_error: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  conflict: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  error: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
};

export function ResponseInspector({
  statusKind,
  statusLabel,
  latencyLabel,
  executionResult,
  outputText,
  collapsed = false,
  onToggleCollapse,
}: ResponseInspectorProps) {
  return (
    <div className="rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={
                collapsed ? 'Expand Response Inspector' : 'Collapse Response Inspector'
              }
              title={
                collapsed ? 'Expand response pane' : 'Shrink response pane'
              }
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {collapsed ? (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Response Inspector
          </h3>
          <span
            data-testid="response-status-pill"
            className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold ${PILL_CLASS[statusKind]}`}
          >
            {statusLabel}
          </span>
          {latencyLabel && (
            <span className="text-[11px] font-mono text-slate-400">
              {latencyLabel}
            </span>
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          {executionResult && executionResult.results.length > 0 && (
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex flex-wrap gap-1.5">
              {executionResult.results.map((stepRes, idx) => (
                <span
                  key={`${stepRes.op_type}-${idx}`}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono border ${
                    stepRes.success
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                  }`}
                >
                  #{idx + 1} {stepRes.op_type}: {stepRes.success ? 'ok' : stepRes.error_code ?? 'err'}
                </span>
              ))}
            </div>
          )}

          <div className="p-4">
            <CodeViewer
              title="Formatted Execution Response"
              code={outputText}
              copyLabel="Copy Output"
            />
          </div>
        </>
      )}
    </div>
  );
}
