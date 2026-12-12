import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react';
import type { OperationStepSchema, ProtocolLiteral } from '../../api/types';
import {
  PIPELINE_PRESETS,
  WORKBENCH_QUICK_ADD_OPS,
  summarizeStep,
  type PipelinePreset,
} from './presets';

export interface SavedPipelinesSidebarProps {
  protocol: ProtocolLiteral;
  onLoadPreset: (preset: PipelinePreset) => void;
  onAddStep: (opType: string) => void;
}

export function SavedPipelinesSidebar({
  protocol,
  onLoadPreset,
  onAddStep,
}: SavedPipelinesSidebarProps) {
  const quickOps = WORKBENCH_QUICK_ADD_OPS[protocol];

  return (
    <aside
      aria-label="Saved Pipelines"
      className="lg:col-span-3 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col"
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Saved Pipelines
        </h3>
        <span className="text-[10px] font-mono text-slate-400">YAML presets</span>
      </div>

      <div className="p-2.5 space-y-1.5 flex-1">
        {PIPELINE_PRESETS.map((preset) => {
          const isMatch = preset.protocol === protocol;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onLoadPreset(preset)}
              className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                isMatch
                  ? 'border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  : 'border-slate-200/70 dark:border-slate-800/70 opacity-75 hover:opacity-100 hover:border-cyan-500/40'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold truncate">{preset.name}</span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 uppercase shrink-0">
                  {preset.protocol}
                </span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {preset.desc}
              </div>
            </button>
          );
        })}
      </div>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Add {protocol.toUpperCase()} Step
        </div>
        <div className="flex flex-wrap gap-1.5">
          {quickOps.map((op) => (
            <button
              key={op}
              type="button"
              onClick={() => onAddStep(op)}
              className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 border border-slate-200 dark:border-slate-700 font-mono text-[10px] font-semibold transition-colors"
            >
              + {op}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}

export interface OrderedStepsListProps {
  steps: OperationStepSchema[];
  selectedIndex: number;
  onSelectStep: (index: number) => void;
  onMoveStep: (index: number, delta: -1 | 1) => void;
  onRemoveStep: (index: number) => void;
  onClearSteps: () => void;
}

export function OrderedStepsList({
  steps,
  selectedIndex,
  onSelectStep,
  onMoveStep,
  onRemoveStep,
  onClearSteps,
}: OrderedStepsListProps) {
  return (
    <div className="md:col-span-5 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Ordered Steps ({steps.length})
        </span>
        {steps.length > 0 && (
          <button
            type="button"
            onClick={onClearSteps}
            className="inline-flex items-center gap-1 text-[11px] text-rose-500 hover:underline"
          >
            <Trash2 className="w-3 h-3" aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {steps.length === 0 ? (
        <div className="p-4 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-400">
          No steps yet. Add an operation from the left panel.
        </div>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {steps.map((step, idx) => {
            const selected = idx === selectedIndex;
            const summary = summarizeStep(step);
            return (
              <div
                key={`${step.op_type}-${idx}`}
                className={`p-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                  selected
                    ? 'bg-cyan-500/10 border-cyan-500/40'
                    : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectStep(idx)}
                  aria-current={selected ? 'step' : undefined}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="w-4 h-4 rounded-md bg-slate-200 dark:bg-slate-700 text-[10px] font-mono flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-mono font-bold text-cyan-700 dark:text-cyan-300 truncate">
                      {step.op_type}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-1">
                    {summary}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMoveStep(idx, -1)}
                    aria-label={`Move step ${idx + 1} up`}
                    title="Move Up"
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-500"
                  >
                    <ArrowUp className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === steps.length - 1}
                    onClick={() => onMoveStep(idx, 1)}
                    aria-label={`Move step ${idx + 1} down`}
                    title="Move Down"
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-500"
                  >
                    <ArrowDown className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveStep(idx)}
                    aria-label={`Remove step ${idx + 1}`}
                    title="Remove"
                    className="p-1 rounded hover:bg-rose-500/20 text-rose-500"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
