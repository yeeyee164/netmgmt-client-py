import { Fragment, useId, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { AuditLogEntry } from './sessionStore';

export interface AuditLogTableProps {
  entries: AuditLogEntry[];
  onReplay: (entry: AuditLogEntry) => void;
  onClear?: () => void;
}

const SOURCE_LABELS: Record<NonNullable<AuditLogEntry['source']>, string> = {
  workbench: 'Workbench',
  test_caps: 'Test Caps',
  session_action: 'Session',
};

export function AuditLogTable({
  entries,
  onReplay,
  onClear,
}: AuditLogTableProps) {
  const titleId = useId();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleToggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const handleCopyEntry = async (entry: AuditLogEntry) => {
    const payload = JSON.stringify(entry, null, 2);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      }
      setCopiedId(entry.id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === entry.id ? null : cur));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in non-secure contexts
    }
  };

  return (
    <div className="rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={titleId} className="text-sm font-bold">
            Session RPC & Pipeline Audit Log
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click any row to inspect request steps, payloads, and latency stats
            (never persists credentials)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
          </span>
          {entries.length > 0 && onClear && (
            <button
              type="button"
              onClick={() => {
                setExpandedId(null);
                onClear();
              }}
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
          className="overflow-x-auto max-h-[34rem] focus-visible:outline-2 focus-visible:outline-cyan-500"
        >
          <table className="w-full text-left text-xs border-separate border-spacing-0">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/90 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
              <tr>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Timestamp
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Target
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Protocol
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Pipeline / Operation
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Status
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800"
                >
                  Latency
                </th>
                <th
                  scope="col"
                  className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-right"
                >
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {entries.map((log) => {
                const isExpanded = expandedId === log.id;
                const badgeClass =
                  log.status === 'OK'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400';

                return (
                  <Fragment key={log.id}>
                    <tr
                      onClick={() => handleToggleExpand(log.id)}
                      className={`cursor-pointer transition-colors ${
                        isExpanded
                          ? 'bg-cyan-500/5 dark:bg-cyan-500/10'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={`Inspect details for ${log.deviceId} ${log.summary}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleExpand(log.id);
                            }}
                            className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                          <span>{log.timestamp}</span>
                        </div>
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
                          onClick={(e) => {
                            e.stopPropagation();
                            onReplay(log);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 text-[11px] font-semibold transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          <span>Replay</span>
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr data-testid={`audit-detail-${log.id}`}>
                        <td
                          colSpan={7}
                          className="p-4 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                              <span className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                Target: {log.target}
                              </span>
                              {log.source && (
                                <span className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                  Source: {SOURCE_LABELS[log.source]}
                                </span>
                              )}
                              {log.errorCode && (
                                <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                                  Code: {log.errorCode}
                                </span>
                              )}
                              {log.executionStats && (
                                <>
                                  <span className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                    Connect:{' '}
                                    {Math.round(log.executionStats.connect_duration_ms)} ms
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                    Req/Resp: {log.executionStats.request_payload_bytes} B /{' '}
                                    {log.executionStats.response_payload_bytes} B
                                  </span>
                                  {log.executionStats.validation_passed !== null && (
                                    <span className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                      YANG Validation:{' '}
                                      {log.executionStats.validation_passed
                                        ? 'Passed'
                                        : 'Failed'}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleCopyEntry(log)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-cyan-500/50 text-[11px] font-medium transition-colors"
                              >
                                {copiedId === log.id ? (
                                  <>
                                    <Check
                                      className="w-3 h-3 text-emerald-500"
                                      aria-hidden="true"
                                    />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" aria-hidden="true" />
                                    <span>Copy JSON</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onReplay(log)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold transition-colors"
                              >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                <span>Replay in Workbench</span>
                              </button>
                            </div>
                          </div>

                          {log.errorMessage && (
                            <div
                              role="alert"
                              className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-mono"
                            >
                              {log.errorMessage}
                            </div>
                          )}

                          {log.stepResults && log.stepResults.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Step Results ({log.stepResults.length})
                              </div>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                {log.stepResults.map((stepRes, idx) => (
                                  <div
                                    key={`${log.id}-step-${idx}`}
                                    className="p-2.5 rounded-xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                                      <span className="font-semibold">
                                        #{idx + 1} {stepRes.op_type}
                                        {stepRes.op_id ? ` (${stepRes.op_id})` : ''}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                                          stepRes.success
                                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                        }`}
                                      >
                                        {stepRes.success
                                          ? 'OK'
                                          : stepRes.error_code ?? 'ERR'}
                                      </span>
                                    </div>
                                    {stepRes.error && (
                                      <div className="text-[11px] text-rose-600 dark:text-rose-400 font-mono">
                                        {stepRes.error}
                                      </div>
                                    )}
                                    {stepRes.dataPreview && (
                                      <pre className="p-2 rounded-lg bg-term text-term-text term-surface text-[11px] font-mono max-h-36 overflow-auto whitespace-pre-wrap break-all">
                                        {stepRes.dataPreview}
                                      </pre>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Request Steps JSON
                              </div>
                              <pre className="p-3 rounded-xl bg-term text-term-text term-surface text-[11px] font-mono max-h-56 overflow-auto whitespace-pre-wrap break-words">
                                {JSON.stringify(log.steps, null, 2)}
                              </pre>
                            </div>
                            <div className="space-y-1">
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Response Payload
                              </div>
                              <pre className="p-3 rounded-xl bg-term text-term-text term-surface text-[11px] font-mono max-h-56 overflow-auto whitespace-pre-wrap break-words">
                                {log.responsePreview ??
                                  'No response payload captured for this entry.'}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
