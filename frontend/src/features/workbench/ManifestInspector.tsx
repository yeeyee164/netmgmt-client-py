import { useId, useRef, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, Play, ShieldCheck } from 'lucide-react';
import type { ProtocolLiteral } from '../../api/types';
import { CodeViewer } from '../../components/CodeViewer';
import { ResizableSplit } from '../../components/ResizableSplit';
import { OrderedStepsList } from './PipelineBuilder';
import { StepEditor } from './StepEditor';
import {
  resolveStepProtocol,
  type PipelineProtocolKind,
  type WorkbenchStep,
} from './presets';

export type BuilderTabId = 'visual' | 'yaml' | 'dto';

export interface ManifestInspectorProps {
  activeTab: BuilderTabId;
  onSelectTab: (tab: BuilderTabId) => void;
  protocol: ProtocolLiteral;
  pipelineProtocol?: PipelineProtocolKind;
  steps: WorkbenchStep[];
  selectedStepIndex: number;
  onSelectStep: (idx: number) => void;
  onMoveStep: (idx: number, delta: -1 | 1) => void;
  onRemoveStep: (idx: number) => void;
  onClearSteps: () => void;
  onChangeStep: (updated: WorkbenchStep) => void;
  onPopOutStep?: (idx: number) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  yamlText: string;
  dtoJsonText: string;
  dtoEndpointLabel: string;
  isRunning: boolean;
  isValidating: boolean;
  onValidate: () => void;
  onExecute: () => void;
}

const TABS: ReadonlyArray<{ id: BuilderTabId; label: string }> = [
  { id: 'visual', label: 'Visual Pipeline' },
  { id: 'yaml', label: 'YAML Manifest' },
  { id: 'dto', label: 'REST DTO' },
];

export function ManifestInspector({
  activeTab,
  onSelectTab,
  protocol,
  pipelineProtocol,
  steps,
  selectedStepIndex,
  onSelectStep,
  onMoveStep,
  onRemoveStep,
  onClearSteps,
  onChangeStep,
  onPopOutStep,
  collapsed = false,
  onToggleCollapse,
  yamlText,
  dtoJsonText,
  dtoEndpointLabel,
  isRunning,
  isValidating,
  onValidate,
  onExecute,
}: ManifestInspectorProps) {
  const baseId = useId();
  const tabRefs = useRef<Record<BuilderTabId, HTMLButtonElement | null>>({
    visual: null,
    yaml: null,
    dto: null,
  });

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    idx: number,
  ) => {
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (event.key === 'ArrowLeft')
      nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = TABS.length - 1;

    if (nextIdx === null) return;
    event.preventDefault();
    const nextTab = TABS[nextIdx];
    onSelectTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  const busy = isRunning || isValidating;

  return (
    <div className="rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={
                collapsed ? 'Expand Pipeline Configure' : 'Collapse Pipeline Configure'
              }
              title={
                collapsed ? 'Expand pipeline pane' : 'Shrink pipeline pane'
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
          <div
            role="tablist"
            aria-label="Pipeline Inspector"
            className="flex items-center gap-1 overflow-x-auto"
          >
          {TABS.map((tab, idx) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`${baseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500 ${
                  active
                    ? 'text-cyan-600 dark:text-cyan-400 border-b-2 border-cyan-500'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border-b-2 border-transparent'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || steps.length === 0}
            onClick={onValidate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-200 dark:border-slate-700 text-xs font-semibold transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isValidating ? 'Validating...' : 'Validate YANG'}</span>
          </button>
          <button
            type="button"
            disabled={busy || steps.length === 0}
            onClick={onExecute}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-all"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isRunning ? 'Running...' : 'Run Pipeline'}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-visual`}
            hidden={activeTab !== 'visual'}
          >
            <div className="p-4">
              <ResizableSplit
                direction="horizontal"
                storageKey="netmgmt_wb_step_split"
                defaultRatio={0.38}
                minRatio={0.22}
                maxRatio={0.68}
                separatorLabel="Resize Pipeline Steps and Editor"
                first={
                  <OrderedStepsList
                    steps={steps}
                    selectedIndex={selectedStepIndex}
                    fallbackProtocol={protocol}
                    pipelineProtocol={pipelineProtocol}
                    onSelectStep={onSelectStep}
                    onMoveStep={onMoveStep}
                    onRemoveStep={onRemoveStep}
                    onClearSteps={onClearSteps}
                    onPopOutStep={onPopOutStep}
                  />
                }
                second={
                  <StepEditor
                    protocol={
                      steps[selectedStepIndex]
                        ? resolveStepProtocol(steps[selectedStepIndex], protocol)
                        : protocol
                    }
                    step={steps[selectedStepIndex]}
                    stepIndex={selectedStepIndex}
                    onChange={onChangeStep}
                    onPopOut={
                      onPopOutStep && steps[selectedStepIndex]
                        ? () => onPopOutStep(selectedStepIndex)
                        : undefined
                    }
                  />
                }
              />
            </div>
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-yaml`}
            hidden={activeTab !== 'yaml'}
          >
            <div className="p-4">
              <CodeViewer
                title="Compatible with python client_main.py -c pipeline.yaml (FileConfigBuilder)"
                code={yamlText}
                copyLabel="Copy YAML"
                textClassName="text-cyan-300"
              />
            </div>
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-dto`}
            hidden={activeTab !== 'dto'}
          >
            <div className="p-4">
              <CodeViewer
                title={dtoEndpointLabel}
                code={dtoJsonText}
                copyLabel="Copy JSON"
                textClassName="text-indigo-300"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
