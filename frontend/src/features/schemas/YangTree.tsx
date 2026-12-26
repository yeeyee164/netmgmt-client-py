import { ChevronDown, ChevronRight } from 'lucide-react';
import type { SchemaTreeNodeSchema } from '../../api/types';

export interface YangTreeProps {
  nodes: SchemaTreeNodeSchema[];
  selectedNodeId: string | null;
  expandedIds: Record<string, boolean>;
  searchQuery: string;
  onToggleExpand: (nodeId: string) => void;
  onSelectNode: (node: SchemaTreeNodeSchema) => void;
}

function nodeMatchesQuery(node: SchemaTreeNodeSchema, q: string): boolean {
  if (!q) return true;
  if (
    node.name.toLowerCase().includes(q) ||
    node.path.toLowerCase().includes(q) ||
    (node.type && node.type.toLowerCase().includes(q))
  ) {
    return true;
  }
  return node.children.some((child) => nodeMatchesQuery(child, q));
}

export function YangTree({
  nodes,
  selectedNodeId,
  expandedIds,
  searchQuery,
  onToggleExpand,
  onSelectNode,
}: YangTreeProps) {
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const renderNodes = (
    items: SchemaTreeNodeSchema[],
    depth: number,
  ): React.ReactNode => {
    const visible = items.filter((n) => nodeMatchesQuery(n, normalizedQuery));
    return visible.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = normalizedQuery
        ? true
        : Boolean(expandedIds[node.id]);
      const isSelected = selectedNodeId === node.id;
      const keysLabel =
        node.kind === 'list' && node.keys.length > 0
          ? ` [${node.keys.join(', ')}]`
          : '';

      return (
        <div key={node.id} role="none">
          <div
            role="treeitem"
            aria-selected={isSelected}
            aria-expanded={hasChildren ? isExpanded : undefined}
            tabIndex={0}
            onClick={() => onSelectNode(node)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectNode(node);
              } else if (e.key === 'ArrowRight' && hasChildren && !isExpanded) {
                e.preventDefault();
                onToggleExpand(node.id);
              } else if (e.key === 'ArrowLeft' && hasChildren && isExpanded) {
                e.preventDefault();
                onToggleExpand(node.id);
              }
            }}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`pr-2 py-1.5 rounded-lg cursor-pointer flex items-center justify-between gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500 ${
              isSelected
                ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-semibold'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  type="button"
                  aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${node.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpand(node.id);
                  }}
                  className="w-4 h-4 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span
                  aria-hidden="true"
                  className="w-4 h-4 inline-flex items-center justify-center text-cyan-500/60 shrink-0"
                >
                  •
                </span>
              )}
              <span className="truncate">
                {node.name}
                {keysLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
              {node.type && (
                <span className="text-slate-400 hidden sm:inline">
                  {node.type}
                </span>
              )}
              <span
                className={
                  node.config ? 'text-emerald-500 font-semibold' : 'text-slate-400'
                }
              >
                {node.config ? 'rw' : 'ro'}
              </span>
            </div>
          </div>

          {hasChildren && isExpanded && (
            <div role="group">{renderNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  const treeContent = renderNodes(nodes, 0);

  return (
    <div
      role="tree"
      aria-label="YANG Module Tree"
      className="p-3 space-y-1 max-h-[540px] overflow-y-auto font-mono text-xs"
    >
      {Array.isArray(treeContent) && treeContent.length > 0 ? (
        treeContent
      ) : (
        <div className="text-center py-6 text-slate-400">
          {normalizedQuery
            ? `No YANG nodes match "${searchQuery.trim()}"`
            : 'No compiled YANG nodes available for this profile.'}
        </div>
      )}
    </div>
  );
}
