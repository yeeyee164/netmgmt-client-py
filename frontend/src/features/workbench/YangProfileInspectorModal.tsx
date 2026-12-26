import { useEffect } from 'react';
import { Database, ExternalLink, Layers, X } from 'lucide-react';
import { useProfileModules, useSchemaTree } from '../../api/schemas';
import type { ProtocolLiteral, SchemaProfileSummarySchema } from '../../api/types';

export interface YangProfileInspectorModalProps {
  open: boolean;
  protocol: ProtocolLiteral;
  profile: SchemaProfileSummarySchema | null;
  profileId: string;
  onClose: () => void;
  onOpenInExplorer: (profileId: string) => void;
}

export function YangProfileInspectorModal({
  open,
  protocol,
  profile,
  profileId,
  onClose,
  onOpenInExplorer,
}: YangProfileInspectorModalProps) {
  const modulesQuery = useProfileModules(open ? profileId : null);
  const treeQuery = useSchemaTree(open ? profileId : null, {
    maxDepth: 2,
    enabled: open && Boolean(profileId),
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !profileId) return null;

  const modules = modulesQuery.data ?? [];
  const treeNodes = treeQuery.data?.nodes ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="YANG Profile Inspector"
        className="w-full max-w-2xl rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Database className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {profile?.display_name || profileId}
              </h2>
              <div className="text-[11px] font-mono text-slate-500 truncate">
                {protocol.toUpperCase()} • {profileId}
                {profile?.source_kind ? ` • ${profile.source_kind}` : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close YANG Profile Inspector"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] uppercase text-slate-400">Available Modules</div>
              <div className="text-sm font-bold font-mono mt-0.5">
                {profile?.module_count ?? modules.length}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] uppercase text-slate-400">Declared Modules</div>
              <div className="text-sm font-bold font-mono mt-0.5">
                {profile?.declared_module_count ?? profile?.module_count ?? modules.length}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] uppercase text-slate-400">Compiled Roots</div>
              <div className="text-sm font-bold font-mono mt-0.5">
                {treeNodes.length}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] uppercase text-slate-400">Bound Devices</div>
              <div className="text-sm font-bold font-mono mt-0.5 truncate">
                {profile?.device_keys?.length ? profile.device_keys.join(', ') : 'Shared'}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Indexed YANG Modules ({modules.length})</span>
            </div>
            {modulesQuery.isLoading ? (
              <div className="text-slate-400">Loading module list...</div>
            ) : modules.length === 0 ? (
              <div className="p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-400">
                No locally cached `.yang` files linked to this profile yet. Use the NETCONF YANG Gatherer in YANG Explorer to fetch models from a device.
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto flex flex-wrap gap-1.5">
                {modules.map((mod, idx) => (
                  <span
                    key={`${mod.name}-${mod.revision ?? idx}`}
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]"
                  >
                    {mod.name}
                    {mod.revision ? `@${mod.revision}` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Compiled Schema Roots Preview
            </div>
            {treeQuery.isLoading ? (
              <div className="text-slate-400">Compiling schema tree preview...</div>
            ) : treeQuery.error ? (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500">
                {treeQuery.error instanceof Error
                  ? treeQuery.error.message
                  : 'Unable to compile schema tree.'}
              </div>
            ) : treeNodes.length === 0 ? (
              <div className="p-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-400">
                No top-level data nodes compiled for this profile.
              </div>
            ) : (
              <div className="max-h-44 overflow-y-auto space-y-1">
                {treeNodes.map((root) => (
                  <div
                    key={root.id}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex items-center justify-between font-mono text-[11px]"
                  >
                    <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                      {root.name}
                    </span>
                    <span className="text-slate-400">
                      {root.children.length} root child(ren)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-700 text-xs font-medium"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenInExplorer(profileId);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open in YANG Explorer</span>
          </button>
        </div>
      </div>
    </div>
  );
}
