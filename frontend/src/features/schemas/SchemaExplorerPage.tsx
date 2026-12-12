import { useEffect, useMemo, useState } from 'react';
import { Database, Search } from 'lucide-react';
import {
  useSchemaProfiles,
  useSchemaStatistics,
  useSchemaTree,
} from '../../api/schemas';
import type { SchemaTreeNodeSchema } from '../../api/types';
import { NodeInspector } from './NodeInspector';
import { YangTree } from './YangTree';

export interface SchemaExplorerPageProps {
  selectedTargetId: string;
  onSendGet: (path: string) => void;
  onSendSet: (path: string, value: string, valueType: string | null) => void;
  onSubscribe: (path: string) => void;
}

function findNodeById(
  nodes: SchemaTreeNodeSchema[],
  id: string | null,
): SchemaTreeNodeSchema | null {
  if (!id) return null;
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children.length > 0) {
      const found = findNodeById(n.children, id);
      if (found) return found;
    }
  }
  return null;
}

function collectDefaultExpanded(
  nodes: SchemaTreeNodeSchema[],
  maxDepth = 2,
  depth = 0,
): Record<string, boolean> {
  const expanded: Record<string, boolean> = {};
  if (depth >= maxDepth) return expanded;
  for (const n of nodes) {
    if (n.children.length > 0) {
      expanded[n.id] = true;
      Object.assign(expanded, collectDefaultExpanded(n.children, maxDepth, depth + 1));
    }
  }
  return expanded;
}

export function SchemaExplorerPage({
  selectedTargetId,
  onSendGet,
  onSendSet,
  onSubscribe,
}: SchemaExplorerPageProps) {
  const profilesQuery = useSchemaProfiles();
  const statsQuery = useSchemaStatistics();

  const profiles = useMemo(
    () => profilesQuery.data ?? [],
    [profilesQuery.data],
  );

  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [rawSearch, setRawSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (profiles.length > 0 && !profiles.some((p) => p.profile_id === selectedProfileId)) {
      setSelectedProfileId(profiles[0].profile_id);
    }
  }, [profiles, selectedProfileId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(rawSearch);
    }, 150);
    return () => clearTimeout(timer);
  }, [rawSearch]);

  const treeQuery = useSchemaTree(selectedProfileId || null);
  const treeNodes = useMemo(
    () => treeQuery.data?.nodes ?? [],
    [treeQuery.data],
  );

  useEffect(() => {
    if (treeNodes.length === 0) {
      setSelectedNodeId(null);
      setExpandedIds({});
      return;
    }
    setExpandedIds(collectDefaultExpanded(treeNodes, 2));
    setSelectedNodeId((prev) =>
      findNodeById(treeNodes, prev) ? prev : treeNodes[0].id,
    );
  }, [treeNodes]);

  const selectedNode = useMemo(
    () => findNodeById(treeNodes, selectedNodeId) ?? treeNodes[0] ?? null,
    [treeNodes, selectedNodeId],
  );

  const cachedModuleCount = Number(
    statsQuery.data?.statistics?.schema_modules ??
      treeQuery.data?.module_count ??
      0,
  );

  const handleToggleExpand = (nodeId: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [nodeId]: !prev[nodeId],
    }));
  };

  return (
    <section aria-label="YANG Schema Explorer" className="space-y-4">
      <div className="p-3.5 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <label
              htmlFor="schema-profile-select"
              className="text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Schema Profile:
            </label>
            <select
              id="schema-profile-select"
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              disabled={profiles.length === 0}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-medium disabled:opacity-60"
            >
              {profiles.length === 0 ? (
                <option value="">No cached profiles</option>
              ) : (
                profiles.map((prof) => (
                  <option key={prof.profile_id} value={prof.profile_id}>
                    {prof.profile_id} ({prof.module_count} modules)
                  </option>
                ))
              )}
            </select>
          </div>

          <span className="px-2.5 py-1 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-mono border border-emerald-500/30">
            {cachedModuleCount} cached modules
          </span>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="yang-search-input" className="sr-only">
            Filter YANG nodes
          </label>
          <input
            id="yang-search-input"
            type="text"
            value={rawSearch}
            onChange={(e) => setRawSearch(e.target.value)}
            placeholder="Filter YANG nodes (e.g. mtu, hostname)..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />
        </div>
      </div>

      {profiles.length === 0 && !profilesQuery.isLoading ? (
        <div className="p-8 rounded-2xl bg-surface dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <Database className="w-6 h-6 mx-auto text-slate-400" aria-hidden="true" />
          <div className="text-xs font-semibold">No YANG Schema Profiles Cached</div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Run a schema-enabled operation or pre-load a YANG directory into{' '}
            <code>SchemaManager</code> to populate schema profiles for interactive
            tree browsing.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                YANG Module Tree
              </h3>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <span className="text-emerald-500">rw = config</span>
                <span className="text-slate-400">ro = state</span>
              </div>
            </div>

            {profilesQuery.isLoading ||
            treeQuery.isLoading ||
            (profiles.length > 0 && !selectedProfileId) ? (
              <div className="p-4 space-y-2">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-6 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <YangTree
                nodes={treeNodes}
                selectedNodeId={selectedNode?.id ?? null}
                expandedIds={expandedIds}
                searchQuery={debouncedSearch}
                onToggleExpand={handleToggleExpand}
                onSelectNode={(n) => setSelectedNodeId(n.id)}
              />
            )}
          </div>

          <div className="lg:col-span-7">
            <NodeInspector
              profileId={selectedProfileId}
              selectedTargetId={selectedTargetId}
              node={selectedNode}
              onSendGet={onSendGet}
              onSendSet={onSendSet}
              onSubscribe={onSubscribe}
            />
          </div>
        </div>
      )}
    </section>
  );
}
