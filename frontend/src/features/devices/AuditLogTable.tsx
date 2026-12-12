import { useId } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { AuditLogEntry } from './sessionStore';

export interface AuditLogTableProps {
  entries: AuditLogEntry[];
  onReplay: (entry: AuditLogEntry) => void;
  onClear?: () => void;
}

export function AuditLogTable({
  entries,
  onReplay,
  onClear,
}: AuditLogTableProps) {
  const titleId = useId();

  return (
    <div className="rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={titleId} className="text-sm font-bold">
            Session RPC & Pipeline Audit Log
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Client-session execution history from Workbench &amp; Test Caps (never
            persists credentials)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
          </span>
          {entries.length > 0 && onClear && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-500 text-[11px] font-medium transition-colors"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No RPC executions recorded in this browser session yet. Click{' '}
          <strong className="font-semibold text-slate-700 dark:text-slate-200">
            Test Caps
          </strong>{' '}
          on a device card or run a pipeline in the RPC Workbench.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby={titleId}
          className="overflow-x-auto max-h-96 focus-visible:outline-2 focus-visible:outline-cyan-500"
        >
          <table className="w-full text-left text-xs border-separate border-spacing-0">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/90 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
              <tr>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Timestamp
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Target
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Protocol
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Pipeline / Operation
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
                  Latency
                </th>
                <th scope="col" className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-right">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {entries.map((log) => {
                const badgeClass =
                  log.status === 'OK'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400';

                return (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.timestamp}
                    </td>
                    <th
                      scope="row"
                      className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap text-left"
                    >
                      {log.deviceId}
                    </th>
                    <td className="px-4 py-2.5 font-mono uppercase whitespace-nowrap">
                      {log.protocol}
                    </td>
                    <td
                      title={log.errorMessage ?? log.summary}
                      className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300 max-w-md truncate"
                    >
                      {log.summary}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold ${badgeClass}`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                      {Math.round(log.latencyMs)} ms
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onReplay(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 text-[11px] font-semibold transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Replay</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
