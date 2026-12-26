import { useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Maximize2,
  Minimize2,
  Move,
  X,
} from 'lucide-react';
import type { OperationStepSchema, ProtocolLiteral } from '../../api/types';
import { resolveStepProtocol, type WorkbenchStep } from './presets';
import { StepEditor } from './StepEditor';

export interface FloatingRpcEditorModalProps {
  open: boolean;
  protocol: ProtocolLiteral;
  steps: WorkbenchStep[];
  selectedStepIndex: number;
  onSelectStep: (idx: number) => void;
  onChangeStep: (updated: WorkbenchStep) => void;
  onClose: () => void;
}

export function FloatingRpcEditorModal({
  open,
  protocol,
  steps,
  selectedStepIndex,
  onSelectStep,
  onChangeStep,
  onClose,
}: FloatingRpcEditorModalProps) {
  const [pos, setPos] = useState({ x: 96, y: 72 });
  const [size, setSize] = useState({ width: 780, height: 560 });
  const [maximized, setMaximized] = useState(false);
  const [compactXmlInJson, setCompactXmlInJson] = useState(true);
  const [copiedXml, setCopiedXml] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const currentStep = steps[selectedStepIndex];
  const activeStepProtocol: ProtocolLiteral = currentStep
    ? resolveStepProtocol(currentStep, protocol)
    : protocol;

  const xmlPayloadText =
    typeof currentStep?.xml_payload === 'string'
      ? currentStep.xml_payload
      : null;
  const subtreeXmlText =
    currentStep?.filter_type === 'subtree' &&
    typeof currentStep?.filter_expression === 'string'
      ? currentStep.filter_expression
      : null;

  const hasXmlPayload = Boolean(xmlPayloadText && xmlPayloadText.trim().length > 0);
  const hasSubtreeXml = Boolean(subtreeXmlText && subtreeXmlText.trim().length > 0);
  const previewXmlText = hasXmlPayload
    ? xmlPayloadText
    : hasSubtreeXml
      ? subtreeXmlText
      : null;
  const previewXmlLabel = hasXmlPayload
    ? 'XML Payload Preview'
    : 'XML Subtree Filter Preview';

  const sanitizedJsonStep: OperationStepSchema | null = currentStep
    ? (() => {
        const { protocol: _frontendOnly, ...rest } = currentStep;
        return rest;
      })()
    : null;

  const displayedJsonStep: OperationStepSchema | Record<string, never> =
    !sanitizedJsonStep
      ? {}
      : compactXmlInJson
        ? {
            ...sanitizedJsonStep,
            ...(hasXmlPayload ? { xml_payload: '<xml_payload>' } : {}),
            ...(hasSubtreeXml ? { filter_expression: '<xml_subtree_filter>' } : {}),
          }
        : sanitizedJsonStep;

  const handleCopyXml = async () => {
    if (!previewXmlText) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(previewXmlText);
      }
      setCopiedXml(true);
      setTimeout(() => setCopiedXml(false), 1500);
    } catch {
      // Clipboard may be unavailable in non-secure contexts
    }
  };

  const handleDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = pos.x;
    const originY = pos.y;

    const onMove = (moveEv: PointerEvent) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const nextX = Math.max(16, Math.min(vw - 260, originX + (moveEv.clientX - startX)));
      const nextY = Math.max(16, Math.min(vh - 120, originY + (moveEv.clientY - startY)));
      setPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const originW = size.width;
    const originH = size.height;

    const onMove = (moveEv: PointerEvent) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      setSize({
        width: Math.max(480, Math.min(vw - 32, originW + (moveEv.clientX - startX))),
        height: Math.max(380, Math.min(vh - 32, originH + (moveEv.clientY - startY))),
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const frameStyle = maximized
    ? { left: '16px', top: '16px', width: 'calc(100vw - 32px)', height: 'calc(100vh - 32px)' }
    : {
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `min(${size.width}px, calc(100vw - 32px))`,
        height: `min(${size.height}px, calc(100vh - 32px))`,
      };

  return (
    <div
      role="dialog"
      aria-label="Floating RPC Editor"
      style={frameStyle}
      className="fixed z-50 rounded-2xl bg-surface dark:bg-slate-900 border border-cyan-500/40 shadow-2xl flex flex-col overflow-hidden"
    >
      <div
        onPointerDown={handleDragStart}
        className={`px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-800/90 flex items-center justify-between gap-2 select-none ${
          maximized ? '' : 'cursor-move'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Move className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold truncate">
            Floating RPC Editor — Step {selectedStepIndex + 1} / {Math.max(1, steps.length)} (
            {currentStep?.op_type ?? 'none'} · {activeStepProtocol.toUpperCase()})
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={selectedStepIndex <= 0}
            onClick={() => onSelectStep(selectedStepIndex - 1)}
            aria-label="Previous step"
            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={selectedStepIndex >= steps.length - 1}
            onClick={() => onSelectStep(selectedStepIndex + 1)}
            aria-label="Next step"
            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setMaximized((prev) => !prev)}
            aria-label={maximized ? 'Restore window size' : 'Maximize window'}
            className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            {maximized ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Floating RPC Editor"
            className="p-1.5 rounded-lg hover:bg-rose-500/20 hover:text-rose-500"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 min-w-0">
          <StepEditor
            protocol={activeStepProtocol}
            step={currentStep}
            stepIndex={selectedStepIndex}
            onChange={onChangeStep}
            isFloating={true}
          />
        </div>
        <div className="lg:col-span-4 min-w-0 flex flex-col gap-3">
          <div className="flex flex-col min-h-0 flex-1">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Live Step JSON
              </div>
              {previewXmlText !== null && (
                <button
                  type="button"
                  aria-pressed={!compactXmlInJson}
                  onClick={() => setCompactXmlInJson((prev) => !prev)}
                  className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[10px] font-mono font-medium text-slate-600 dark:text-slate-300 transition-colors"
                >
                  {compactXmlInJson ? 'Raw XML' : 'Compact'}
                </button>
              )}
            </div>
            <pre
              data-testid="floating-live-step-json"
              className="term-surface flex-1 p-3 rounded-xl bg-term text-cyan-300 border border-slate-800 font-mono text-[11px] overflow-auto max-h-64 lg:max-h-none"
            >
              {JSON.stringify(displayedJsonStep, null, 2)}
            </pre>
          </div>

          {previewXmlText !== null && (
            <div className="flex flex-col min-h-0 flex-1">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 truncate">
                    {previewXmlLabel}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-500 shrink-0">
                    {previewXmlText.split('\n').length}L · {previewXmlText.length}B
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyXml()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300 shrink-0 transition-colors"
                >
                  {copiedXml ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      <span>Copy XML</span>
                    </>
                  )}
                </button>
              </div>
              <pre
                data-testid="floating-xml-preview"
                className="term-surface flex-1 p-3 rounded-xl bg-term text-emerald-300 border border-slate-800 font-mono text-[11px] overflow-auto whitespace-pre max-h-64 lg:max-h-none"
              >
                {previewXmlText}
              </pre>
            </div>
          )}
        </div>
      </div>

      {!maximized && (
        <div
          onPointerDown={handleResizeStart}
          title="Drag corner to resize window"
          aria-label="Resize Floating RPC Editor"
          className="h-3 w-full cursor-ns-resize flex items-center justify-end pr-1.5 pb-1 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800"
        >
          <span
            onPointerDown={handleResizeStart}
            className="w-3 h-3 cursor-nwse-resize border-r-2 border-b-2 border-slate-400 dark:border-slate-600"
          />
        </div>
      )}
    </div>
  );
}
