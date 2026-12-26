import { useSyncExternalStore } from 'react';
import type { ProtocolLiteral } from '../../api/types';
import {
  PIPELINE_PRESETS,
  derivePipelineProtocol,
  formatPipelineProtocolLabel,
  tagStepsWithProtocol,
  type PipelinePreset,
  type PipelineProtocolKind,
  type WorkbenchStep,
} from './presets';
import type { BuilderTabId } from './ManifestInspector';

export interface SavedPipeline extends PipelinePreset {
  isBuiltin?: boolean;
  updatedAt?: number;
}

export interface WorkbenchDraft {
  protocol: ProtocolLiteral;
  steps: WorkbenchStep[];
  selectedStepIndex: number;
  builderTab: BuilderTabId;
  activePipelineId: string | null;
  selectedSchemaProfileId: string;
  gnmiTargetId?: string;
  netconfTargetId?: string;
}

export const SAVED_PIPELINES_STORAGE_KEY = 'netmgmt_workbench_saved_pipelines';
export const WORKBENCH_DRAFT_STORAGE_KEY = 'netmgmt_workbench_draft';

const pipelineListeners = new Set<() => void>();

function makeInitialPipelines(): SavedPipeline[] {
  return PIPELINE_PRESETS.map((p) => ({
    ...structuredClone(p),
    isBuiltin: true,
    updatedAt: 0,
  }));
}

function readStoredPipelines(): SavedPipeline[] {
  if (typeof localStorage === 'undefined') {
    return makeInitialPipelines();
  }
  try {
    const raw = localStorage.getItem(SAVED_PIPELINES_STORAGE_KEY);
    if (!raw) return makeInitialPipelines();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return makeInitialPipelines();
    }
    return (parsed as SavedPipeline[]).map((p) => {
      const fallback: ProtocolLiteral =
        p.protocol === 'netconf' ? 'netconf' : 'gnmi';
      const normalizedSteps = tagStepsWithProtocol(
        Array.isArray(p.steps) ? p.steps : [],
        fallback,
      );
      return {
        ...p,
        protocol: derivePipelineProtocol(normalizedSteps, fallback),
        steps: normalizedSteps,
      };
    });
  } catch {
    return makeInitialPipelines();
  }
}

let pipelinesCache: SavedPipeline[] = readStoredPipelines();

function persistPipelines(next: SavedPipeline[]): void {
  pipelinesCache = next;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SAVED_PIPELINES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  for (const listener of pipelineListeners) {
    listener();
  }
}

export function getSavedPipelines(): SavedPipeline[] {
  return pipelinesCache;
}

export function saveNewPipeline(params: {
  name: string;
  desc?: string;
  protocol: PipelineProtocolKind;
  steps: WorkbenchStep[];
}): SavedPipeline {
  const cleanName = params.name.trim() || 'Custom Pipeline';
  const fallback: ProtocolLiteral =
    params.protocol === 'netconf' ? 'netconf' : 'gnmi';
  const taggedSteps = tagStepsWithProtocol(params.steps, fallback);
  const derivedProto = derivePipelineProtocol(taggedSteps, fallback);
  const entry: SavedPipeline = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    desc:
      params.desc?.trim() ||
      `${taggedSteps.length} ${formatPipelineProtocolLabel(derivedProto)} step(s)`,
    protocol: derivedProto,
    steps: taggedSteps,
    isBuiltin: false,
    updatedAt: Date.now(),
  };
  persistPipelines([entry, ...pipelinesCache]);
  return entry;
}

export function updateSavedPipeline(
  id: string,
  patch: {
    name?: string;
    desc?: string;
    protocol?: PipelineProtocolKind;
    steps?: WorkbenchStep[];
  },
): SavedPipeline | null {
  let updatedItem: SavedPipeline | null = null;
  const next = pipelinesCache.map((p) => {
    if (p.id !== id) return p;
    const fallback: ProtocolLiteral =
      (patch.protocol ?? p.protocol) === 'netconf' ? 'netconf' : 'gnmi';
    const nextSteps =
      patch.steps !== undefined
        ? tagStepsWithProtocol(patch.steps, fallback)
        : p.steps;
    const derivedProto = derivePipelineProtocol(nextSteps, fallback);
    updatedItem = {
      ...p,
      ...(patch.name !== undefined ? { name: patch.name.trim() || p.name } : {}),
      ...(patch.desc !== undefined ? { desc: patch.desc.trim() } : {}),
      protocol: derivedProto,
      steps: nextSteps,
      updatedAt: Date.now(),
    };
    return updatedItem;
  });
  if (updatedItem) {
    persistPipelines(next);
  }
  return updatedItem;
}

export function duplicateSavedPipeline(id: string): SavedPipeline | null {
  const source = pipelinesCache.find((p) => p.id === id);
  if (!source) return null;
  const copy: SavedPipeline = {
    ...structuredClone(source),
    id: `copy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${source.name} (Copy)`,
    isBuiltin: false,
    updatedAt: Date.now(),
  };
  persistPipelines([copy, ...pipelinesCache]);
  return copy;
}

export function deleteSavedPipeline(id: string): void {
  const next = pipelinesCache.filter((p) => p.id !== id);
  persistPipelines(next);
}

export function resetSavedPipelinesToDefaults(): void {
  const defaults = makeInitialPipelines();
  pipelinesCache = defaults;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(SAVED_PIPELINES_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  for (const listener of pipelineListeners) {
    listener();
  }
}

export function useSavedPipelines() {
  const pipelines = useSyncExternalStore(
    (cb) => {
      pipelineListeners.add(cb);
      return () => {
        pipelineListeners.delete(cb);
      };
    },
    getSavedPipelines,
    getSavedPipelines,
  );

  return {
    pipelines,
    saveNewPipeline,
    updateSavedPipeline,
    duplicateSavedPipeline,
    deleteSavedPipeline,
    resetSavedPipelinesToDefaults,
  };
}

let memoryDraftCache: WorkbenchDraft | null = null;

export function getWorkbenchDraft(): WorkbenchDraft | null {
  if (memoryDraftCache) return memoryDraftCache;
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(WORKBENCH_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkbenchDraft;
    if (!parsed || !Array.isArray(parsed.steps)) return null;
    memoryDraftCache = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function saveWorkbenchDraft(draft: WorkbenchDraft): void {
  memoryDraftCache = {
    ...draft,
    steps: structuredClone(draft.steps),
  };
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(
        WORKBENCH_DRAFT_STORAGE_KEY,
        JSON.stringify(memoryDraftCache),
      );
    } catch {
      // ignore storage errors
    }
  }
}

export function resetWorkbenchStoreForTests(): void {
  memoryDraftCache = null;
  pipelinesCache = makeInitialPipelines();
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(WORKBENCH_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(SAVED_PIPELINES_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  for (const listener of pipelineListeners) {
    listener();
  }
}
