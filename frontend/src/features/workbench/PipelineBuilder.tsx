import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { ProtocolLiteral } from '../../api/types';
import {
  PIPELINE_PRESETS,
  WORKBENCH_QUICK_ADD_OPS,
  derivePipelineProtocol,
  formatPipelineProtocolLabel,
  resolveStepProtocol,
  summarizeStep,
  type PipelinePreset,
  type PipelineProtocolKind,
  type WorkbenchStep,
} from './presets';
import type { SavedPipeline } from './workbenchStore';

function protocolBadgeClass(kind: PipelineProtocolKind): string {
  if (kind === 'gnmi+netconf') {
    return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30';
  }
  if (kind === 'netconf') {
    return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30';
  }
  return 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30';
}

export interface SavedPipelinesSidebarProps {
  protocol: ProtocolLiteral;
  onLoadPreset: (preset: PipelinePreset) => void;
  onAddStep: (opType: string) => void;
  pipelines?: SavedPipeline[];
  activePipelineId?: string | null;
  onSaveCurrent?: (name: string, desc: string) => void;
  onOverwriteActive?: () => void;
  onRenamePipeline?: (id: string, name: string, desc: string) => void;
  onDuplicatePipeline?: (id: string) => void;
  onDeletePipeline?: (id: string) => void;
  onResetDefaults?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function SavedPipelinesSidebar({
  protocol,
  onLoadPreset,
  onAddStep,
  pipelines,
  activePipelineId = null,
  onSaveCurrent,
  onOverwriteActive,
  onRenamePipeline,
  onDuplicatePipeline,
  onDeletePipeline,
  onResetDefaults,
  collapsed = false,
  onToggleCollapse,
}: SavedPipelinesSidebarProps) {
  const quickOps = WORKBENCH_QUICK_ADD_OPS[protocol];
  const effectivePipelines: SavedPipeline[] = pipelines ?? PIPELINE_PRESETS;

  const [showSaveForm, setShowSaveForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  if (collapsed && onToggleCollapse) {
    return (
      <aside
        aria-label="Saved Pipelines"
        className="rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-2 flex lg:flex-col items-center justify-between gap-2"
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={false}
          aria-label="Expand Saved Pipelines"
          title="Expand Saved Pipelines"
          className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 text-slate-600 dark:text-slate-300 transition-colors"
        >
          <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
        </button>
        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 lg:[writing-mode:vertical-rl] lg:py-2">
          Saved ({effectivePipelines.length})
        </span>
      </aside>
    );
  }

  const handleCreateSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveCurrent) return;
    onSaveCurrent(newName, newDesc);
    setNewName('');
    setNewDesc('');
    setShowSaveForm(false);
  };

  const startRename = (preset: SavedPipeline) => {
    setEditingId(preset.id);
    setEditName(preset.name);
    setEditDesc(preset.desc);
  };

  const commitRename = (id: string) => {
    onRenamePipeline?.(id, editName, editDesc);
    setEditingId(null);
  };

  return (
    <aside
      aria-label="Saved Pipelines"
      className="h-full rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col"
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
            Saved Pipelines
          </h3>
          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500">
            {effectivePipelines.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {onSaveCurrent && (
            <button
              type="button"
              onClick={() => setShowSaveForm((prev) => !prev)}
              aria-label="Save New Pipeline"
              title="Save current pipeline"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-700 dark:text-cyan-300 text-[10px] font-semibold transition-colors"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              <span>Save</span>
            </button>
          )}
          {onResetDefaults && (
            <button
              type="button"
              onClick={onResetDefaults}
              aria-label="Reset Default Pipelines"
              title="Restore built-in presets"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={true}
              aria-label="Collapse Saved Pipelines"
              title="Shrink Saved Pipelines"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {showSaveForm && onSaveCurrent && (
        <form
          onSubmit={handleCreateSave}
          className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 space-y-1.5"
        >
          <input
            type="text"
            aria-label="New pipeline name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Pipeline name..."
            className="w-full px-2.5 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
          />
          <input
            type="text"
            aria-label="New pipeline description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Short description (optional)"
            className="w-full px-2.5 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
          />
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setShowSaveForm(false)}
              className="px-2 py-1 rounded-md text-[10px] text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-2.5 py-1 rounded-md bg-cyan-600 hover:bg-cyan-500 text-white text-[10px] font-semibold"
            >
              Save Pipeline
            </button>
          </div>
        </form>
      )}

      {activePipelineId && onOverwriteActive && (
        <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-cyan-500/5 flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-cyan-700 dark:text-cyan-300 truncate">
            Active preset selected
          </span>
          <button
            type="button"
            onClick={onOverwriteActive}
            className="px-2 py-0.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[10px] font-semibold shrink-0"
          >
            Update Saved
          </button>
        </div>
      )}

      <div className="p-2.5 space-y-1.5 flex-1 overflow-y-auto">
        {effectivePipelines.length === 0 ? (
          <div className="p-4 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-[11px] text-slate-400">
            No saved pipelines. Click <strong>Save</strong> above to store the current steps.
          </div>
        ) : (
          effectivePipelines.map((preset) => {
            const fallback: ProtocolLiteral =
              preset.protocol === 'netconf' ? 'netconf' : 'gnmi';
            const derivedProto = derivePipelineProtocol(preset.steps, fallback);
            const isMatch =
              derivedProto === protocol || derivedProto === 'gnmi+netconf';
            const isActive = preset.id === activePipelineId;
            const isEditing = editingId === preset.id;

            if (isEditing) {
              return (
                <div
                  key={preset.id}
                  className="p-2.5 rounded-xl border border-cyan-500/40 bg-slate-50 dark:bg-slate-800/60 space-y-1.5"
                >
                  <input
                    type="text"
                    aria-label="Edit pipeline name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-2 py-1 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  />
                  <input
                    type="text"
                    aria-label="Edit pipeline description"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full px-2 py-1 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                  />
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel rename"
                      className="p-1 rounded text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => commitRename(preset.id)}
                      aria-label="Confirm rename"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-semibold"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={preset.id}
                className={`group rounded-xl border transition-colors ${
                  isActive
                    ? 'border-cyan-500/60 bg-cyan-500/10'
                    : isMatch
                      ? 'border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      : 'border-slate-200/70 dark:border-slate-800/70 opacity-80 hover:opacity-100 hover:border-cyan-500/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onLoadPreset(preset)}
                  className="w-full text-left p-2.5 pb-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold truncate">{preset.name}</span>
                    <span
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase shrink-0 font-semibold ${protocolBadgeClass(
                        derivedProto,
                      )}`}
                    >
                      {formatPipelineProtocolLabel(derivedProto)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {preset.desc}
                  </div>
                </button>

                {(onRenamePipeline || onDuplicatePipeline || onDeletePipeline) && (
                  <div className="px-2.5 pb-1.5 flex items-center justify-between text-[10px] text-slate-400">
                    <span className="font-mono">{preset.steps.length} step(s)</span>
                    <div className="flex items-center gap-0.5">
                      {onRenamePipeline && (
                        <button
                          type="button"
                          onClick={() => startRename(preset)}
                          aria-label={`Rename ${preset.name}`}
                          title="Rename pipeline"
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                      {onDuplicatePipeline && (
                        <button
                          type="button"
                          onClick={() => onDuplicatePipeline(preset.id)}
                          aria-label={`Duplicate ${preset.name}`}
                          title="Duplicate pipeline"
                          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                      {onDeletePipeline && (
                        <button
                          type="button"
                          onClick={() => onDeletePipeline(preset.id)}
                          aria-label={`Delete ${preset.name}`}
                          title="Delete pipeline"
                          className="p-1 rounded hover:bg-rose-500/20 hover:text-rose-500"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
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
  steps: WorkbenchStep[];
  selectedIndex: number;
  fallbackProtocol?: ProtocolLiteral;
  pipelineProtocol?: PipelineProtocolKind;
  onSelectStep: (index: number) => void;
  onMoveStep: (index: number, delta: -1 | 1) => void;
  onRemoveStep: (index: number) => void;
  onClearSteps: () => void;
  onPopOutStep?: (index: number) => void;
}

export function OrderedStepsList({
  steps,
  selectedIndex,
  fallbackProtocol = 'gnmi',
  pipelineProtocol,
  onSelectStep,
  onMoveStep,
  onRemoveStep,
  onClearSteps,
  onPopOutStep,
}: OrderedStepsListProps) {
  const effectivePipelineProto =
    pipelineProtocol ?? derivePipelineProtocol(steps, fallbackProtocol);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Ordered Steps ({steps.length})
          </span>
          {steps.length > 0 && (
            <span
              data-testid="ordered-steps-protocol-badge"
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold uppercase shrink-0 ${protocolBadgeClass(
                effectivePipelineProto,
              )}`}
            >
              {formatPipelineProtocolLabel(effectivePipelineProto)}
            </span>
          )}
        </div>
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
            const stepProto = resolveStepProtocol(step, fallbackProtocol);
            return (
              <div
                key={`${stepProto}-${step.op_type}-${idx}`}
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
                    <span
                      className={`px-1 py-0.5 rounded text-[9px] font-mono font-semibold uppercase shrink-0 ${protocolBadgeClass(
                        stepProto,
                      )}`}
                    >
                      {stepProto}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-1">
                    {summary}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {onPopOutStep && (
                    <button
                      type="button"
                      onClick={() => onPopOutStep(idx)}
                      aria-label={`Pop out editor for step ${idx + 1}`}
                      title="Open in Floating Editor"
                      className="p-1 rounded hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 text-slate-500"
                    >
                      <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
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
